import type { PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import { usePaseo, useWorkspaces } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { archiveMany } from "./archive-many";
import { archiveStateOf, markArchiving, settleArchive, useAnyBlocked } from "./archive-state";
import { useT } from "./i18n";
import { byIndicator } from "./workspace-status";
import { canMarkRead, canMarkUnread, markRead, markUnread, readStateAvailable } from "./read-state";
import { HoverTooltip } from "./tooltip";
import { pressModifiers, useEscapeKey } from "./web";

interface SelectionState {
  readonly keys: ReadonlySet<string>;
  /** Where the next Shift+press range starts. */
  readonly anchor: string | null;
  /** The selection before the current run of Shift+presses, so a closer Shift+press shrinks the range. */
  readonly base: ReadonlySet<string> | null;
}

const perWorkspace = (workspace: PluginWorkspaceSnapshot) => ({ key: workspace.ref.key, title: workspace.title ?? workspace.name });

/** How long the Archive button waits for the confirming second press. */
const CONFIRM_MS = 3000;

function withRange(base: ReadonlySet<string>, order: readonly string[], from: number, to: number): Set<string> {
  const next = new Set(base);
  for (let index = Math.min(from, to); index <= Math.max(from, to); index += 1) next.add(order[index]!);
  return next;
}

/**
 * Select mode, as in Paseo's sidebar (Finder-style): Shift+press selects a range, Cmd+press (Ctrl off macOS)
 * toggles one row, and either enters select mode. A Shift+press outside select mode starts the range at the
 * open workspace. In select mode every press selects, so touch can keep tapping without a modifier.
 */
export function useWorkspaceSelection(availableKeys: ReadonlySet<string>) {
  const [state, setState] = useState<SelectionState | null>(null);
  const current = useRef(state);
  current.current = state;
  // Archived or removed workspaces leave the selection (derived state, set during render).
  if (state && [...state.keys].some((key) => !availableKeys.has(key))) {
    const keys = new Set([...state.keys].filter((key) => availableKeys.has(key)));
    const anchor = state.anchor && availableKeys.has(state.anchor) ? state.anchor : null;
    setState({ keys, anchor, base: null });
  }
  /**
   * Routes a workspace row press; returns true when it selected instead of opening.
   * `order` is the visible workspace keys, top to bottom; `openKey` the open workspace.
   */
  const press = useCallback((key: string, event: unknown, order: readonly string[], openKey: string | null): boolean => {
    const { shift, mod } = pressModifiers(event);
    const before = current.current;
    if (!before && !shift && !mod) return false;
    if (shift) {
      const base = before ? (before.base ?? before.keys) : new Set<string>();
      const anchor = before?.anchor ?? openKey;
      const from = anchor ? order.indexOf(anchor) : -1;
      const to = order.indexOf(key);
      if (from < 0 || to < 0) setState({ keys: new Set([...base, key]), anchor: key, base: null });
      else setState({ keys: withRange(base, order, from, to), anchor, base });
      return true;
    }
    const keys = new Set(before?.keys ?? []);
    if (!keys.delete(key)) keys.add(key);
    setState({ keys, anchor: key, base: null });
    return true;
  }, []);
  const exit = useCallback(() => setState(null), []);
  return { active: state !== null, keys: state?.keys ?? EMPTY, press, exit };
}

const EMPTY: ReadonlySet<string> = new Set();

export function Checkbox({ checked, mixed = false, theme }: { checked: boolean; mixed?: boolean; theme: PluginTheme }) {
  return (
    <Icon
      name={checked ? "SquareCheck" : mixed ? "SquareMinus" : "Square"}
      color={checked || mixed ? theme.colors.foreground : theme.colors.foregroundMuted}
      size={14}
    />
  );
}

function BarButton({
  label,
  onPress,
  disabled = false,
  theme,
  children,
}: {
  label: string;
  onPress(): void;
  disabled?: boolean;
  theme: PluginTheme;
  children: ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        minWidth: 26,
        height: 26,
        paddingHorizontal: 8,
        borderRadius: 6,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        opacity: disabled ? 0.5 : 1,
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
      })}
    >
      {children}
      {hovered ? <HoverTooltip label={label} offset={36} theme={theme} /> : null}
    </Pressable>
  );
}

/**
 * The bar shown in select mode over the bottom of the list: the count, mark read or unread, Archive (press
 * twice), and exit.
 * Escape exits too.
 */
export function SelectionBar({
  keys,
  onExit,
  theme,
  rightInset = 0,
}: {
  keys: ReadonlySet<string>;
  onExit(): void;
  theme: PluginTheme;
  rightInset?: number;
}) {
  const t = useT();
  const paseo = usePaseo();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const [marking, setMarking] = useState(false);
  const archiving = progress !== null;
  const busy = archiving || marking;
  const exit = useCallback(() => {
    if (!busy) onExit();
  }, [busy, onExit]);
  useEscapeKey(true, exit);
  const isChosen = useCallback((workspace: PluginWorkspaceSnapshot) => keys.has(workspace.ref.key), [keys]);
  const chosen = useWorkspaces({ where: isChosen, groupBy: perWorkspace });
  const byStatus = useWorkspaces({ where: isChosen, groupBy: byIndicator });
  const readable = readStateAvailable();
  const unread = byStatus.flatMap((group) => (canMarkRead(group.key as PluginWorkspaceSnapshot["indicator"]) ? group.items : []));
  const read = byStatus.flatMap((group) => (canMarkUnread(group.key as PluginWorkspaceSnapshot["indicator"]) ? group.items : []));
  const mark = (action: () => Promise<number>) => {
    if (busy) return;
    setMarking(true);
    void action()
      .then(
        (failed) => {
          if (failed > 0) toast.show(t("selection.markFailed", { count: failed }), { variant: "error" });
        },
        (error: unknown) => toast.show(error instanceof Error ? error.message : String(error), { variant: "error" }),
      )
      .finally(() => setMarking(false));
  };
  const markAllRead = () =>
    mark(async () => {
      await markRead(unread);
      return 0;
    });
  const markAllUnread = () => mark(async () => (await markUnread(read)).length);
  const targets = useMemo(
    () => chosen.flatMap((group) => (group.items[0] ? [{ ref: group.items[0], title: group.title ?? String(group.key) }] : [])),
    [chosen],
  );
  const count = keys.size;
  const blocked = useAnyBlocked(keys);
  const archive = () => {
    if (count === 0 || busy) return;
    if (!confirming) {
      setConfirming(true);
      timer.current = setTimeout(() => setConfirming(false), CONFIRM_MS);
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    setConfirming(false);
    setProgress({ done: 0, total: count });
    // Rows that already show a warning are archived anyway; the others get their first attempt.
    const accepted = targets.map((target) => {
      const state = archiveStateOf(target.ref.key);
      return state?.phase === "blocked" ? { ...target, warning: state.warning } : target;
    });
    markArchiving(targets.map((target) => target.ref.key));
    void archiveMany(paseo, accepted, (done, target, warning) => {
      settleArchive(target.ref.key, warning);
      setProgress({ done, total: count });
    }).then(({ archived, failures }) => {
      setProgress(null);
      if (archived > 0) toast.show(t("bulkArchive.archivedToast", { count: archived }), { variant: "success" });
      const failed = failures.filter((failure) => !failure.warning);
      if (failed.length > 0) {
        const first = failed[0]!;
        toast.show(t("selection.failed", { count: failed.length, title: first.title, error: first.error }), { variant: "error" });
      }
      if (!failures.length) onExit();
    });
  };
  const muted = theme.colors.foregroundMuted;
  return (
    <View
      style={{
        position: "absolute",
        left: 8,
        right: 8 + rightInset,
        bottom: 8,
        zIndex: 2,
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingLeft: 10,
        paddingRight: 3,
        paddingVertical: 3,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.2,
        shadowRadius: 8,
      }}
    >
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: 13, lineHeight: 18 }}>
        {archiving
          ? t("bulkArchive.progress", { done: progress.done, total: progress.total })
          : t("bulkArchive.selectedCount", { count })}
      </Text>
      {readable && unread.length > 0 ? (
        <BarButton label={t("selection.markRead", { count: unread.length })} onPress={markAllRead} disabled={busy} theme={theme}>
          <Icon name="CircleCheck" color={muted} size={14} />
        </BarButton>
      ) : null}
      {readable && read.length > 0 ? (
        <BarButton label={t("selection.markUnread", { count: read.length })} onPress={markAllUnread} disabled={busy} theme={theme}>
          <Icon name="Circle" color={muted} size={14} />
        </BarButton>
      ) : null}
      <BarButton
        label={confirming ? t("selection.confirmA11y") : t("bulkArchive.archiveCount", { count })}
        onPress={archive}
        disabled={count === 0 || busy}
        theme={theme}
      >
        {archiving ? (
          <ActivityIndicator size="small" color={muted} style={{ transform: [{ scale: 0.6 }] }} />
        ) : (
          <Icon name="Archive" color={confirming ? theme.colors.statusDanger : muted} size={14} />
        )}
        <Text style={{ color: confirming ? theme.colors.statusDanger : theme.colors.foreground, fontSize: 12, lineHeight: 16 }}>
          {confirming ? t("selection.confirm") : t(blocked ? "workspaceMenu.forceArchive" : "selection.archive")}
        </Text>
      </BarButton>
      <BarButton label={t("selection.exit")} onPress={exit} disabled={busy} theme={theme}>
        <Icon name="X" color={muted} size={14} />
      </BarButton>
    </View>
  );
}
