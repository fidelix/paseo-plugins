import { usePreviewDrag } from "./preview-drag";
import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, Text, View } from "react-native";
import {
  densityMetrics,
  fieldsOnLine,
  ROW_FIELDS,
  type DisplaySettings,
  type FieldPlacement,
} from "../shared/display-settings";
import { previewEdit, type PreviewField } from "../shared/preview-edit";
import { HostTag } from "./host-tag";
import { useT } from "./i18n";
import { useLabelFieldValues } from "./label-fields";
import { usePullRequestBadges } from "./pull-request-fields";
import { ServiceChip } from "./service-fields";
import { HAS_HOVER, useContextMenu } from "./web";
import {
  DiffStats,
  rowGeometry,
  workspaceRowPadding,
  WorkspaceRowContent,
  type FieldEditor,
  type RowFieldValues,
} from "./workspace-row";

// Keep the preview independent of workspace data, including on a fresh install.
const samples = [
  {
    title: "Fix timezone drift in exports",
    number: 128,
    indicator: "attention",
    age: 2,
    branch: "fix/export-timezone",
    host: "Local",
    tag: "QA",
  },
  {
    title: "API v2 · Retry queued jobs",
    number: 126,
    indicator: "running",
    age: 3,
    branch: "feat/queue-retries",
    host: "Build server",
    tag: null,
  },
  {
    title: "Dark mode",
    number: 121,
    indicator: "done",
    age: 5,
    branch: "ui/dark-mode",
    host: "Staging",
    tag: null,
  },
] as const satisfies readonly {
  title: string;
  number: number;
  indicator: WorkspaceIndicator;
  age: number;
  branch: string;
  host: string;
  tag: string | null;
}[];

type Props = {
  theme: PluginTheme;
  settings: DisplaySettings;
  disabled: boolean;
  badges: boolean;
  update(patch: (current: DisplaySettings) => DisplaySettings): Promise<boolean>;
};

function Target({
  field,
  dnd,
  hidden = false,
  label,
  children,
  theme,
  shrink,
  hide,
  menu,
  disabled,
}: {
  field: PreviewField;
  dnd: ReturnType<typeof usePreviewDrag>;
  hidden?: boolean;
  label: string;
  children: ReactNode;
  theme: PluginTheme;
  shrink: number;
  hide(): void;
  menu(): void;
  disabled: boolean;
}) {
  const ref = useRef<View>(null);
  const [hover, setHover] = useState(false);
  useContextMenu(ref, menu, !disabled && !hidden);
  const { bind } = dnd;
  const marker = useSyncExternalStore(dnd.subscribe, () => {
    const drag = dnd.drag.current;
    if (!drag) return null;
    if (drag.source === ref.current) return "source";
    return drag.anchor === ref.current ? drag.target?.into?.side ?? null : null;
  });
  useEffect(() => {
    if (!disabled && ref.current && field !== "activity") return bind(ref.current, field, hidden);
  }, [bind, field, disabled, hidden]);
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onHoverIn={() => {
        if (!dnd.drag.current) setHover(true);
      }}
      onHoverOut={() => setHover(false)}
      onPress={hidden || HAS_HOVER ? hide : menu}
      onLongPress={
        hidden
          ? undefined
          : () => {
              if (!dnd.drag.current) menu();
            }
      }
      hitSlop={2}
      style={{
        opacity: marker === "source" ? 0.45 : 1,
        flexShrink: shrink,
        minWidth: 0,
        borderRadius: 4,
        backgroundColor: hover && !marker ? theme.colors.surface2 : "transparent",
      }}
    >
      <View pointerEvents="none">{children}</View>
      {marker === "before" || marker === "after" ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            width: 2,
            backgroundColor: theme.colors.accent,
            ...(marker === "before" ? { left: 0 } : { right: 0 }),
          }}
        />
      ) : null}
      {hover && !marker && !hidden ? (
        <View
          pointerEvents="none"
          style={{ position: "absolute", right: 0, top: 0, backgroundColor: theme.colors.surface2, borderRadius: 6 }}
        >
          <Icon name="X" size={11} color={theme.colors.foreground} />
        </View>
      ) : null}
    </Pressable>
  );
}

function SampleRow({
  row,
  theme,
  settings,
  edit,
  badges,
}: {
  badges: boolean;
  row: (typeof samples)[number];
  theme: PluginTheme;
  settings: DisplaySettings;
  edit: FieldEditor;
}) {
  const t = useT();
  const metrics = densityMetrics(settings, theme.fontSize?.base);
  const font = { fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight };
  const open = row.indicator === "running";
  const local = row.host === "Local";
  const pull = usePullRequestBadges(
    {
      number: row.number,
      url: null,
      state: open ? "open" : "merged",
      checks: open ? "success" : null,
      failedChecks: 0,
    },
    theme,
    font,
    settings.checksDisplay,
    t,
  );
  const labels = useLabelFieldValues(row.indicator === "done" ? "backend" : null, theme, font);
  const values: RowFieldValues = {
    ...pull,
    ...labels,
    host: settings.showHosts ? (
      <HostTag
        name={row.host}
        fill={false}
        color={local ? theme.colors.accent : theme.colors.foregroundMuted}
        fontSize={font.fontSize + 1}
        lineHeight={font.lineHeight}
        maxWidth={120}
      />
    ) : null,
    services: open ? (
      <ServiceChip chip={{ name: "api", port: null, unhealthy: false }} theme={theme} font={font} />
    ) : null,
    pluginBadges: badges ? row.tag : null,
    project: "demo-app",
    branch: row.branch,
    diffStats: <DiffStats additions={24} deletions={7} theme={theme} metrics={metrics} />,
  };
  const line2 = fieldsOnLine(settings, "line2"),
    line3 = fieldsOnLine(settings, "line3");
  const geometry = rowGeometry(metrics, settings.showStageTrack || [...line2, ...line3].some((f) => values[f] != null));
  const label =
    settings.title === "branch" ? row.branch : settings.title === "name" ? row.branch.split("/")[1] : row.title;
  return (
    <View
      style={{
        minHeight: geometry.rowMinHeight,
        paddingVertical: geometry.rowPaddingVertical,
        paddingLeft: workspaceRowPadding({}, metrics),
        paddingRight: 8,
        gap: metrics.lineGap,
        overflow: "hidden",
        justifyContent: "center",
      }}
    >
      <WorkspaceRowContent
        theme={theme}
        metrics={metrics}
        workspace={{ label, kind: "worktree", indicator: row.indicator }}
        values={values}
        line2={line2}
        line3={line3}
        lastActivity={settings.showLastActivity ? t("time.hoursAgo", { count: row.age }) : null}
        stageIndex={open ? 2 : 4}
        showStageTrack={settings.showStageTrack}
        edit={edit}
      />
    </View>
  );
}

export function RowPreview({ theme, settings, disabled, badges, update }: Props) {
  const t = useT(),
    toast = useToast(),
    c = theme.colors;
  const [menu, setMenu] = useState<PreviewField | null>(null);
  const [undo, setUndo] = useState<ReturnType<typeof previewEdit> | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = disabled || saving;
  useEffect(() => {
    if (undo) {
      const timer = setTimeout(() => setUndo(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [undo]);
  const name = (field: PreviewField) => (field === "activity" ? t("options.showLastActivity") : t(`fields.${field}`));
  const save = async (edit: ReturnType<typeof previewEdit>, reverse = false) => {
    if (busy) return;
    setSaving(true);
    try {
      if (!(await update((current) => edit.apply(current, reverse)))) throw new Error();
      setUndo(reverse ? null : edit);
      setMenu(null);
    } catch {
      toast.show(t("options.saveError"), { variant: "error" });
    } finally {
      setSaving(false);
    }
  };
  const change = (field: PreviewField, target: FieldPlacement) => void save(previewEdit(settings, field, target));
  const hidden: PreviewField[] = ROW_FIELDS.filter(
    (field) =>
      (badges || field !== "pluginBadges") &&
      (settings.fields[field] === "hidden" ||
        (field === "host" && !settings.showHosts) ||
        (field === "checks" && settings.checksDisplay === "none")),
  );
  if (!settings.showLastActivity) hidden.push("activity");
  const visible = (line: "line2" | "line3") => fieldsOnLine(settings, line).filter((field) => !hidden.includes(field));
  const dnd = usePreviewDrag(settings, (field, line, into) => {
    const last = visible(line)
      .filter((key) => key !== field)
      .at(-1);
    const position = into ?? (last ? { anchor: last, side: "after" } : undefined);
    void save(previewEdit(settings, field, line, position));
  });
  const edit: FieldEditor = (field, content, shrink) => (
    <Target
      field={field}
      dnd={dnd}
      theme={theme}
      label={name(field)}
      shrink={shrink}
      hide={() => change(field, "hidden")}
      menu={() => setMenu(field)}
      disabled={busy}
    >
      {content}
    </Target>
  );
  const selectedLine = menu && menu !== "activity" ? settings.fields[menu] : null;
  const siblings = selectedLine && selectedLine !== "hidden" ? visible(selectedLine) : [];
  const muted = { fontSize: 12, color: c.foregroundMuted };
  return (
    <View style={{ gap: 9 }}>
      <View
        style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, minHeight: 23 }}
      >
        <Text style={{ ...muted, fontSize: 11, fontWeight: "600", letterSpacing: 0.6, textTransform: "uppercase" }}>
          {t("options.preview")}
        </Text>
        {undo ? (
          <Pressable accessibilityRole="button" disabled={busy} hitSlop={5} onPress={() => void save(undo, true)}>
            <Text style={{ color: c.accent, fontSize: 12 }}>
              {t("options.undo")} · {name(undo.field)}
            </Text>
          </Pressable>
        ) : (
          <Text style={{ ...muted, flexShrink: 1, textAlign: "right" }}>
            {t(HAS_HOVER ? "options.previewHint" : "options.previewTouch")}
          </Text>
        )}
      </View>
      <View
        style={{
          borderRadius: 9,
          borderWidth: 1,
          borderColor: c.border,
          backgroundColor: c.surface0,
          paddingVertical: 5,
        }}
      >
        {samples.map((row) => (
          <SampleRow key={row.number} row={row} badges={badges} theme={theme} settings={settings} edit={edit} />
        ))}
      </View>
      <DropArea dnd={dnd} theme={theme}>
        {menu ? (
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
            <Text style={muted}>{name(menu)}</Text>
            {menu !== "activity" && selectedLine && selectedLine !== "hidden"
              ? ([-1, 1] as const).map((delta) => {
                  const anchor = siblings[siblings.indexOf(menu) + delta];
                  return (
                    <Pressable
                      key={delta}
                      accessibilityRole="button"
                      accessibilityLabel={t(delta < 0 ? "options.moveLeft" : "options.moveRight")}
                      disabled={busy || !anchor}
                      onPress={() =>
                        void save(
                          previewEdit(settings, menu, selectedLine, { anchor, side: delta < 0 ? "before" : "after" }),
                        )
                      }
                      style={{ padding: 7, opacity: anchor ? 1 : 0.3 }}
                    >
                      <Icon name={delta < 0 ? "ChevronLeft" : "ChevronRight"} size={15} color={c.foreground} />
                    </Pressable>
                  );
                })
              : null}
            {(["line2", "line3", "hidden"] as const).map((value) =>
              menu === "activity" && value !== "hidden" ? null : (
                <Pressable
                  key={value}
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => change(menu, value)}
                  style={{
                    paddingHorizontal: 9,
                    paddingVertical: 7,
                    borderRadius: 6,
                    backgroundColor: menu !== "activity" && settings.fields[menu] === value ? c.surface2 : c.surface1,
                  }}
                >
                  <Text style={{ fontSize: 12, color: c.foreground }}>
                    {t(value === "hidden" ? "options.off" : value === "line2" ? "options.line2" : "options.line3")}
                  </Text>
                </Pressable>
              ),
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("common.close")}
              onPress={() => setMenu(null)}
              hitSlop={6}
            >
              <Icon name="X" size={15} color={c.foregroundMuted} />
            </Pressable>
          </View>
        ) : hidden.length ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <Text style={[muted, { marginRight: 4 }]}>{t("options.hidden")}</Text>
            {hidden.map((field) => (
              <Target
                key={field}
                field={field}
                dnd={dnd}
                hidden
                theme={theme}
                label={name(field)}
                disabled={busy}
                shrink={0}
                hide={() => change(field, "line2")}
                menu={() => setMenu(field)}
              >
                <View
                  style={{
                    flexDirection: "row",
                    gap: 4,
                    alignItems: "center",
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                    borderWidth: 1,
                    borderColor: c.border,
                    backgroundColor: c.surface1,
                    borderRadius: 7,
                  }}
                >
                  <Icon name="Plus" size={12} color={c.foregroundMuted} />
                  <Text style={{ color: c.foreground, fontSize: 12 }}>{name(field)}</Text>
                </View>
              </Target>
            ))}
          </View>
        ) : null}
      </DropArea>
    </View>
  );
}

// Both layers stay mounted so the modal and every hit target keep their position throughout a drag.
function DropArea({
  dnd,
  theme,
  children,
}: {
  dnd: ReturnType<typeof usePreviewDrag>;
  theme: PluginTheme;
  children: ReactNode;
}) {
  const t = useT();
  const c = theme.colors;
  const active = useSyncExternalStore(dnd.subscribe, () => {
    const drag = dnd.drag.current;
    return drag ? drag.target?.line ?? "dragging" : null;
  });
  return (
    <View style={{ minHeight: 31 }}>
      <View style={{ opacity: active ? 0 : 1 }} pointerEvents={active ? "none" : "auto"}>
        {children}
      </View>
      <View
        pointerEvents="none"
        aria-hidden={!active}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          flexDirection: "row",
          gap: 8,
          opacity: active ? 1 : 0,
        }}
      >
        {(["line2", "line3"] as const).map((line) => (
          <View
            key={line}
            ref={dnd.lane(line)}
            style={{
              flex: 1,
              borderRadius: 6,
              borderWidth: 1,
              borderStyle: "dashed",
              borderColor: active === line ? c.accent : c.border,
              height: 31,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: 12, color: active === line ? c.accent : c.foregroundMuted }}>
              {active ? t(line === "line2" ? "options.line2" : "options.line3") : null}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
