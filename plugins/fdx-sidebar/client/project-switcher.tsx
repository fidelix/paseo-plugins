import type { PluginTheme } from "@getpaseo/plugin";
import type { ProjectRef } from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { MAX_PROJECT_SHORTCUTS } from "../shared/focus";
import { type Anchor, Dropdown, anchorOf } from "./dropdown";
import { rowHoverColor } from "./hover";
import { useT } from "./i18n";
import { ProjectIcon } from "./project-icon";
import { indicatorColor } from "./status-indicator";
import { IS_MAC, IS_WEB, type KeyPress, useContextMenu, useKeyDown } from "./web";

export interface SwitcherProject {
  /** Shared project key, the same on every host. */
  readonly key: string;
  readonly title: string;
  /** One host's project ref, for the icon; null while no host lists the project. */
  readonly ref: ProjectRef | null;
  readonly workspaces: number;
  /** Workspaces waiting on the user (needs input). */
  readonly waiting: number;
  readonly running: number;
}

const TILE_HEIGHT = 40;
/** The list scrolls past this height, so the popover fits under its button. */
const LIST_MAX_HEIGHT = 340;
const BUTTON_HEIGHT = 34;
const MOD = IS_MAC ? "⌘" : "Ctrl+";
const CTRL = IS_MAC ? "⌃" : "Ctrl+";

function Kbd({ text, theme }: { text: string; theme: PluginTheme }) {
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 4,
        paddingHorizontal: 4,
        minWidth: 18,
        alignItems: "center",
      }}
    >
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 10.5, lineHeight: 15 }}>{text}</Text>
    </View>
  );
}

/** Waiting (amber) then running (blue) counts, as status dots with numbers. */
function Signals({ project, theme, size = 12 }: { project: SwitcherProject; theme: PluginTheme; size?: number }) {
  const entries = [
    { count: project.waiting, color: indicatorColor(theme, "needs_input") },
    { count: project.running, color: indicatorColor(theme, "running") },
  ].filter((entry) => entry.count > 0);
  if (entries.length === 0) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      {entries.map((entry) => (
        <View key={entry.color} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: entry.color }} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: size, lineHeight: size + 4 }}>{entry.count}</Text>
        </View>
      ))}
    </View>
  );
}

function IconButton({
  icon,
  label,
  onPress,
  theme,
}: {
  icon: string;
  label: string;
  onPress(event: unknown): void;
  theme: PluginTheme;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        width: 28,
        height: BUTTON_HEIGHT,
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
      })}
    >
      <Icon name={icon} color={theme.colors.foregroundMuted} size={15} />
    </Pressable>
  );
}

function ProjectShortcut({
  project,
  on,
  onFocus,
  onMenu,
  theme,
}: {
  project: SwitcherProject;
  on: boolean;
  onFocus(key: string): void;
  onMenu(event: unknown, project: SwitcherProject): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const tileRef = useRef<View>(null);
  const openMenu = (event: unknown) => onMenu(event, project);
  useContextMenu(tileRef, openMenu);
  const pip = project.waiting > 0 ? "needs_input" : project.running > 0 ? "running" : null;
  return (
    <Pressable
      ref={tileRef}
      accessibilityRole="button"
      accessibilityLabel={t("switcher.openProject", { name: project.title })}
      accessibilityState={{ selected: on }}
      onPress={() => onFocus(project.key)}
      onLongPress={openMenu}
      style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flex: 1,
        maxWidth: 72,
        height: TILE_HEIGHT,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: on ? theme.colors.foregroundMuted : theme.colors.border,
        backgroundColor: on || hovered ? theme.colors.surface2 : theme.colors.surface1,
        alignItems: "center",
        justifyContent: "center",
      })}
    >
      {project.ref ? (
        <ProjectIcon reference={project.ref} identity={project.key} title={project.title} size={18} />
      ) : (
        <Text style={{ color: theme.colors.foreground, fontSize: 14 }}>{project.title.slice(0, 1)}</Text>
      )}
      {pip ? (
        <View
          style={{
            position: "absolute",
            top: 5,
            right: 6,
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: indicatorColor(theme, pip),
          }}
        />
      ) : null}
    </Pressable>
  );
}

/**
 * The project switcher at the top of project mode: optional shortcut tiles (pinned projects, Ctrl+1 to Ctrl+9),
 * then the current project's button, which opens a searchable list of every project with what waits on you and what
 * runs in it, and the project's + (new workspace) and ⋯ (menu) buttons.
 */
export function ProjectSwitcher({
  projects,
  focusKey,
  previousKey,
  shortcuts,
  onFocus,
  onToggleShortcut,
  onNewWorkspace,
  onMenu,
  theme,
  fontSize,
}: {
  projects: readonly SwitcherProject[];
  focusKey: string | null;
  previousKey: string | null;
  shortcuts: readonly string[];
  onFocus(key: string): void;
  onToggleShortcut(key: string): void;
  onNewWorkspace: (() => void) | null;
  onMenu(event: unknown, project?: SwitcherProject): void;
  theme: PluginTheme;
  fontSize: number;
}) {
  const t = useT();
  const byKey = useMemo(() => new Map(projects.map((project) => [project.key, project])), [projects]);
  const current = focusKey ? (byKey.get(focusKey) ?? null) : null;
  const tiles = shortcuts.flatMap((key) => {
    const project = byKey.get(key);
    return project ? [project] : [];
  });
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const buttonRef = useRef<View>(null);
  const openList = useCallback((event?: unknown) => {
    const done = (found: Anchor | null) => {
      setAnchor(found);
      setOpen(true);
    };
    if (event) anchorOf(event, done);
    else anchorOf({ currentTarget: buttonRef.current }, done);
  }, []);

  const onKey = useCallback(
    (press: KeyPress): boolean => {
      if (open) return false;
      const primary = IS_MAC ? press.meta && !press.ctrl : press.ctrl && !press.meta;
      if (primary && !press.alt && !press.shift && press.key.toLowerCase() === "p") {
        openList();
        return true;
      }
      if (press.ctrl && !press.meta && !press.alt && !press.shift) {
        const digit = /^Digit([1-9])$/.exec(press.code)?.[1] ?? (/^[1-9]$/.test(press.key) ? press.key : null);
        if (digit) {
          const tile = tiles[Number(digit) - 1];
          if (!tile) return false;
          onFocus(tile.key);
          return true;
        }
        if (press.key === "Tab" && previousKey && byKey.has(previousKey)) {
          onFocus(previousKey);
          return true;
        }
      }
      return false;
    },
    [open, openList, tiles, onFocus, previousKey, byKey],
  );
  useKeyDown(IS_WEB, onKey);
  useContextMenu(buttonRef, onMenu);

  return (
    <View style={{ paddingHorizontal: 10, paddingTop: 8, paddingBottom: 8, gap: 8 }}>
      {tiles.length > 0 ? (
        <View style={{ flexDirection: "row", gap: 6 }}>
          {tiles.map((project) => (
            <ProjectShortcut
              key={project.key}
              project={project}
              on={project.key === focusKey}
              onFocus={onFocus}
              onMenu={onMenu}
              theme={theme}
            />
          ))}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
        <Pressable
          ref={buttonRef}
          accessibilityRole="button"
          accessibilityLabel={t("switcher.a11y", { name: current?.title ?? "" })}
          onPress={(event) => openList(event)}
          style={({ hovered }: { pressed: boolean; hovered?: boolean }) => ({
            flex: 1,
            minWidth: 0,
            height: BUTTON_HEIGHT,
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: 9,
            borderRadius: 9,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: hovered ? theme.colors.surface2 : theme.colors.surface1,
          })}
        >
          {current?.ref ? (
            <ProjectIcon reference={current.ref} identity={current.key} title={current.title} size={fontSize + 2} />
          ) : null}
          <Text
            numberOfLines={1}
            style={{ flexShrink: 1, color: theme.colors.foreground, fontSize, lineHeight: fontSize + 5, fontWeight: "600" }}
          >
            {current?.title ?? t("switcher.choose")}
          </Text>
          <Icon name="ChevronDown" color={theme.colors.foregroundMuted} size={12} />
          <View style={{ flex: 1 }} />
          {current ? <Signals project={{ ...current, running: 0 }} theme={theme} /> : null}
          {IS_WEB ? <Kbd text={`${MOD}P`} theme={theme} /> : null}
        </Pressable>
        {onNewWorkspace ? <IconButton icon="Plus" label={t("common.newWorkspace")} onPress={onNewWorkspace} theme={theme} /> : null}
        <IconButton icon="Ellipsis" label={t("switcher.menu")} onPress={onMenu} theme={theme} />
      </View>
      <SwitcherList
        open={open}
        anchor={anchor}
        projects={projects}
        focusKey={focusKey}
        shortcuts={shortcuts}
        onPick={(key) => {
          setOpen(false);
          onFocus(key);
        }}
        onToggleShortcut={onToggleShortcut}
        onClose={() => setOpen(false)}
        theme={theme}
      />
    </View>
  );
}

function SwitcherList({
  open,
  anchor,
  projects,
  focusKey,
  shortcuts,
  onPick,
  onToggleShortcut,
  onClose,
  theme,
}: {
  open: boolean;
  anchor: Anchor | null;
  projects: readonly SwitcherProject[];
  focusKey: string | null;
  shortcuts: readonly string[];
  onPick(key: string): void;
  onToggleShortcut(key: string): void;
  onClose(): void;
  theme: PluginTheme;
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  useEffect(() => {
    if (open) {
      setQuery("");
      setHighlight(0);
    }
  }, [open]);
  const needle = query.trim().toLowerCase();
  const matching = projects.filter((project) => !needle || project.title.toLowerCase().includes(needle));
  const pinned = shortcuts.flatMap((key) => matching.filter((project) => project.key === key));
  const others = matching
    .filter((project) => !shortcuts.includes(project.key))
    .sort(
      (a, b) =>
        b.waiting - a.waiting || b.running - a.running || b.workspaces - a.workspaces || a.title.localeCompare(b.title),
    );
  const ordered = [...pinned, ...others];
  const safeHighlight = Math.min(highlight, Math.max(0, ordered.length - 1));

  const onKey = useCallback(
    (press: KeyPress): boolean => {
      if (press.key === "ArrowDown") {
        setHighlight((value) => Math.min(value + 1, Math.max(0, ordered.length - 1)));
        return true;
      }
      if (press.key === "ArrowUp") {
        setHighlight((value) => Math.max(0, value - 1));
        return true;
      }
      if (press.key === "Enter") {
        const project = ordered[safeHighlight];
        if (project) onPick(project.key);
        return true;
      }
      const primary = IS_MAC ? press.meta : press.ctrl;
      if (primary && press.key.toLowerCase() === "d") {
        const project = ordered[safeHighlight];
        if (project) onToggleShortcut(project.key);
        return true;
      }
      return false;
    },
    [ordered, safeHighlight, onPick, onToggleShortcut],
  );
  useKeyDown(IS_WEB && open, onKey);

  const width = Math.max(260, anchor?.width ?? 0);
  const renderRow = (project: SwitcherProject, index: number) => {
    const shortcut = shortcuts.indexOf(project.key);
    const lit = index === safeHighlight;
    const on = project.key === focusKey;
    return (
      <Pressable
        key={project.key}
        accessibilityRole="button"
        accessibilityLabel={t("switcher.openProject", { name: project.title })}
        onPress={() => onPick(project.key)}
        onHoverIn={() => setHighlight(index)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 9,
          paddingHorizontal: 8,
          paddingVertical: 6,
          borderRadius: 8,
          backgroundColor: lit ? rowHoverColor(theme) : on ? theme.colors.surface2 : "transparent",
        }}
      >
        <View
          style={{
            width: 26,
            height: 26,
            borderRadius: 7,
            backgroundColor: theme.colors.surface2,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {project.ref ? <ProjectIcon reference={project.ref} identity={project.key} title={project.title} size={15} /> : null}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 17 }}>
            {project.title}
          </Text>
          <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 14 }}>
            {t("switcher.workspaces", { count: project.workspaces })}
          </Text>
        </View>
        <Signals project={project} theme={theme} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t(shortcut >= 0 ? "switcher.unpin" : "switcher.pin", { name: project.title })}
          onPress={(event) => {
            (event as { stopPropagation?: () => void }).stopPropagation?.();
            onToggleShortcut(project.key);
          }}
          hitSlop={4}
          style={{ minWidth: 22, alignItems: "center" }}
        >
          {shortcut >= 0 && shortcut < MAX_PROJECT_SHORTCUTS && IS_WEB ? (
            <Kbd text={`${CTRL}${shortcut + 1}`} theme={theme} />
          ) : (
            <Icon
              name={shortcut >= 0 ? "PinOff" : "Pin"}
              color={lit ? theme.colors.foregroundMuted : "transparent"}
              size={13}
            />
          )}
        </Pressable>
      </Pressable>
    );
  };
  return (
    <Dropdown open={open} anchor={anchor} onClose={onClose} width={width} theme={theme}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 8,
          paddingBottom: 6,
          marginBottom: 2,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <Icon name="Search" color={theme.colors.foregroundMuted} size={13} />
        <TextInput
          value={query}
          onChangeText={(value: string) => {
            setQuery(value);
            setHighlight(0);
          }}
          placeholder={t("switcher.search")}
          placeholderTextColor={theme.colors.foregroundMuted}
          accessibilityLabel={t("switcher.search")}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          style={{
            flex: 1,
            minWidth: 0,
            paddingVertical: 4,
            color: theme.colors.foreground,
            fontSize: 13,
            lineHeight: 18,
            borderWidth: 0,
            backgroundColor: "transparent",
            outlineWidth: 0,
            outlineStyle: "none" as "solid",
          }}
        />
      </View>
      <ScrollView style={{ maxHeight: LIST_MAX_HEIGHT }} contentContainerStyle={{ gap: 1 }}>
        {pinned.length > 0 ? <SectionLabel text={t("switcher.shortcuts")} theme={theme} /> : null}
        {pinned.map((project, index) => renderRow(project, index))}
        {others.length > 0 ? <SectionLabel text={t(pinned.length > 0 ? "switcher.others" : "switcher.projects")} theme={theme} /> : null}
        {others.map((project, index) => renderRow(project, pinned.length + index))}
      </ScrollView>
      {ordered.length === 0 ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12, padding: 8 }}>{t("switcher.noMatches")}</Text>
      ) : null}
      {IS_WEB ? (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 10,
            marginTop: 4,
            paddingTop: 6,
            paddingHorizontal: 8,
            paddingBottom: 2,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
          }}
        >
          <Hint keys={`${CTRL}1–9`} text={t("switcher.hintShortcut")} theme={theme} />
          <Hint keys={`${CTRL}Tab`} text={t("switcher.hintPrevious")} theme={theme} />
          <Hint keys={`${MOD}D`} text={t("switcher.hintPin")} theme={theme} />
        </View>
      ) : null}
    </Dropdown>
  );
}

function SectionLabel({ text, theme }: { text: string; theme: PluginTheme }) {
  return (
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 15, paddingHorizontal: 8, paddingTop: 6, paddingBottom: 3 }}>
      {text}
    </Text>
  );
}

function Hint({ keys, text, theme }: { keys: string; text: string; theme: PluginTheme }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Kbd text={keys} theme={theme} />
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 15 }}>{text}</Text>
    </View>
  );
}
