import { HAS_HOVER } from "./web";
import type { ArchiveWarning } from "./archive";
import { archiveInRow, settleArchive, useArchiveState } from "./archive-state";
import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginSidebarViewProps, WorkspaceRef } from "@getpaseo/plugin/client";
import { usePaseo, useWorkspace } from "@getpaseo/plugin/client";
import { Icon, useToast } from "@getpaseo/plugin/client/ui";
import { Fragment, memo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Animated, Pressable, Text, View } from "react-native";
import {
  type DensityMetrics,
  type DisplaySettings,
  type RowField,
  densityMetrics,
  fieldsOnLine,
} from "../shared/display-settings";
import type { ExtensionTone, WorkspaceMetaItem } from "../shared/extension-api";
import { EMPTY_FDX_METADATA } from "../shared/metadata-keys";
import { ChildrenSummaryChip, InlineFamilyRollup } from "./children-chip";
import { useWorkspaceMetaItems } from "./extension-api";
import { HostTag } from "./host-tag";
import { type RowShows, WorkspaceHoverCard } from "./hover-card";
import { rowHoverColor, useHoverState } from "./hover";
import { useT } from "./i18n";
import { useLabelFieldValues } from "./label-fields";
import { LineageGuidesOverlay } from "./lineage-guides";
import { PluginRowBadges, useHasPluginRowBadges } from "./paseo-compat";
import { usePullRequestFieldValues } from "./pull-request-fields";
import { canMarkRead } from "./read-state";
import { Checkbox } from "./selection";
import { useServiceFieldValues } from "./service-fields";
import { lastActivityText, selectSnapshotFields, snapshotFieldText, useMinuteNow } from "./snapshot-fields";
import { useSidebarIndicator } from "./indicator-context";
import { STATUS_SLOT_SIZE, StatusIndicator } from "./status-indicator";
import { type SidebarForestNode, buildExtensionContext } from "./use-project-forest";
import { StageTrack, stageColor, useWorkspaceStage } from "./stage";
import { CAN_SHOW_INFO_CARD, pressModifiers, useContextMenu } from "./web";

type Navigation = PluginSidebarViewProps["navigation"];

/**
 * Rendered content per field. A missing or null entry means the field has nothing to show.
 * Strings render as muted line text; components render as-is and must style their own text.
 */
export type RowFieldValues = Partial<Record<RowField, ReactNode | null>>;

const EMPTY_VALUES: RowFieldValues = {};
const NO_FIELDS: RowField[] = [];
const EMPTY_META_ITEMS: readonly WorkspaceMetaItem[] = [];
const DOT_GAP = 6;
/** Opacity of a quiet row title, as in Paseo's sidebar. */
export const TITLE_DIM = 0.76;
const PADDING = 8;
/** Touch has no hover: the ⋯ button always shows there, and archiving stays in its menu. */

const ACTION_SIZE = 24;
/** How long the archive button waits for the confirming second press. */
const ARCHIVE_CONFIRM_MS = 3000;

function toneColor(theme: PluginTheme, tone: ExtensionTone | undefined): string {
  switch (tone) {
    case "accent":
      return theme.colors.accent;
    case "success":
      return theme.colors.statusSuccess;
    case "warning":
      return theme.colors.statusWarning;
    case "danger":
      return theme.colors.statusDanger;
    case "neutral":
      return theme.colors.foreground;
    default:
      return theme.colors.foregroundMuted;
  }
}

function formatCount(value: number): string {
  if (value < 1000) return String(value);
  const thousands = value / 1000;
  return `${thousands < 10 ? thousands.toFixed(1).replace(/\.0$/, "") : Math.round(thousands)}k`;
}

/** Diff stats field content; the caller skips it when there are no changes, so its line can collapse. */
export function DiffStats({
  additions,
  deletions,
  theme,
  metrics,
}: {
  additions: number;
  deletions: number;
  theme: PluginTheme;
  metrics: DensityMetrics;
}) {
  const text = { fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight };
  return (
    <View style={{ flexDirection: "row", gap: 4, flexShrink: 0 }}>
      {additions > 0 ? (
        <Text style={{ color: theme.colors.statusSuccess, ...text }}>+{formatCount(additions)}</Text>
      ) : null}
      {deletions > 0 ? (
        <Text style={{ color: theme.colors.statusDanger, ...text }}>−{formatCount(deletions)}</Text>
      ) : null}
    </View>
  );
}

/** Subtle pill rendered on line 2 for Orca hierarchy cues and Extension API v1 meta items. */
function MetaPill({
  label,
  icon,
  color,
  onPress,
  a11yLabel,
  theme,
  fontSize,
}: {
  label: string;
  icon?: string;
  color: string;
  onPress?: () => void;
  a11yLabel?: string;
  theme: PluginTheme;
  fontSize: number;
}) {
  const pillFontSize = Math.max(10, fontSize - 1);
  const content = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
        paddingHorizontal: 5,
        paddingVertical: 0.5,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        maxWidth: 160,
      }}
    >
      {icon ? <Icon name={icon} size={10} color={color} /> : null}
      <Text
        numberOfLines={1}
        style={{
          color,
          fontSize: pillFontSize,
          lineHeight: pillFontSize + 3,
        }}
      >
        {label}
      </Text>
    </View>
  );

  if (!onPress) return content;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11yLabel ?? label}
      onPress={(event) => {
        (event as { stopPropagation?: () => void }).stopPropagation?.();
        onPress();
      }}
      hitSlop={3}
      style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
    >
      {content}
    </Pressable>
  );
}

/** Renders declarative Extension API v1 line 2 pills (`registerWorkspaceMeta`). */
function ExtensionMetaPills({
  items,
  theme,
  fontSize,
}: {
  items: readonly WorkspaceMetaItem[];
  theme: PluginTheme;
  fontSize: number;
}) {
  if (items.length === 0) return null;
  return (
    <>
      {items.map((item) => (
        <MetaPill
          key={item.id}
          label={item.label}
          icon={item.icon}
          color={toneColor(theme, item.tone)}
          onPress={item.onPress}
          a11yLabel={item.tooltip ?? item.label}
          theme={theme}
          fontSize={fontSize}
        />
      ))}
    </>
  );
}

/**
 * A secondary line. Renders nothing when none of its fields or trailing pills has a value,
 * so the row collapses cleanly.
 */
export type FieldEditor = (field: RowField | "activity", content: ReactNode, shrink: number) => ReactNode;
function FieldLine({
  edit,
  fields,
  values,
  track,
  trailing,
  leading,
  badges,
  theme,
  metrics,
}: {
  edit?: FieldEditor;
  fields: RowField[];
  values: RowFieldValues;
  /** The stage track, right-aligned on line 2 beneath the line-1 timestamp. */
  track?: ReactNode;
  /** Right-aligned at the very end of the line, after the track (the children summary on a row's last line). */
  trailing?: ReactNode;
  leading?: ReactNode;
  badges: ReactNode;
  theme: PluginTheme;
  metrics: DensityMetrics;
}) {
  const present = fields.filter((field) => values[field] != null && values[field] !== false && values[field] !== "");
  if (present.length === 0 && !leading && !badges && !track && !trailing) return null;
  const text = {
    color: theme.colors.foregroundMuted,
    fontSize: metrics.secondaryFontSize,
    lineHeight: metrics.secondaryLineHeight,
  };
  const hasLeft = present.length > 0 || Boolean(leading) || Boolean(badges);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        overflow: "hidden",
        paddingLeft: STATUS_SLOT_SIZE + DOT_GAP,
        gap: 8,
      }}
    >
      {hasLeft ? (
        <View
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            alignItems: "center",
            overflow: "hidden",
            gap: leading ? 6 : 0,
          }}
        >
          {leading ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, minWidth: 0 }}>
              {leading}
            </View>
          ) : null}
          {present.length > 0 ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                overflow: "hidden",
                flexShrink: 1,
                minWidth: 0,
                gap: 7,
              }}
            >
              {present.map((field, index) => {
                const value = values[field];
                const shrink = index === present.length - 1 ? 1 : 0;
                if (edit) {
                  const content =
                    typeof value === "string" || typeof value === "number" ? (
                      <Text numberOfLines={1} style={text}>
                        {value}
                      </Text>
                    ) : (
                      value
                    );
                  return <Fragment key={field}>{edit(field, content, shrink)}</Fragment>;
                }
                return (
                  <Fragment key={field}>
                    {typeof value === "string" || typeof value === "number" ? (
                      <Text numberOfLines={1} style={[text, { flexShrink: shrink, minWidth: 0 }]}>
                        {value}
                      </Text>
                    ) : (
                      <View style={{ flexShrink: shrink, minWidth: 0 }}>{value}</View>
                    )}
                  </Fragment>
                );
              })}
            </View>
          ) : null}
          {badges ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                marginLeft: present.length > 0 && !leading ? 6 : 0,
                flexShrink: 1,
                minWidth: 0,
              }}
            >
              {badges}
            </View>
          ) : null}
        </View>
      ) : null}
      {track ? (
        <View style={{ marginLeft: hasLeft ? 0 : "auto", flexShrink: 0, justifyContent: "center" }}>{track}</View>
      ) : null}
      {trailing ? (
        <View style={{ marginLeft: hasLeft || track ? 0 : "auto", flexShrink: 0, justifyContent: "center" }}>
          {trailing}
        </View>
      ) : null}
    </View>
  );
}

type DisclosureLabel =
  | "tree.expandAgents"
  | "tree.collapseAgents"
  | "tree.expandSubAgents"
  | "tree.collapseSubAgents"
  | "tree.expandChildWorkspaces"
  | "tree.collapseChildWorkspaces"
  | "tree.expandRow"
  | "tree.collapseRow";

export interface Disclosure {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  /** Accessibility labels for expanding and collapsing, given the row's name. */
  readonly labels: { readonly expand: DisclosureLabel; readonly collapse: DisclosureLabel };
}

/** Width of the chevron in the gutter left of a row's status slot. */
export const DISCLOSURE_WIDTH = 14;
/** Indentation per tree level (16px keeps deep hierarchies compact while leaving room for lineage guides). */
export const TREE_STEP = 16;

/** Left padding of a workspace row, which local agent rows under it build on. */
export function workspaceRowPadding(
  options: { indent?: number; pinned?: boolean; depth?: number },
  metrics: DensityMetrics,
): number {
  return (options.indent ?? metrics.rowIndent) + (options.depth ?? 0) * TREE_STEP;
}

/**
 * A row's expand chevron (`left` is the row's left padding). With a pointer it takes the status slot while
 * the row is hovered, as Paseo's project chevron takes the project icon, and the row hides its status dot
 * meanwhile; touch keeps it in the gutter left of the slot, always shown.
 */
export function DisclosureButton({
  disclosure,
  name,
  left,
  top,
  height,
  rowHovered,
  hover,
  theme,
}: {
  disclosure: Disclosure;
  name: string;
  left: number;
  top: number;
  height: number;
  rowHovered: boolean;
  /** The row's shared hover, kept on while the pointer is over the chevron. */
  hover?: HoverReport;
  theme: PluginTheme;
}) {
  const t = useT();
  // On web, hovering this nested button fires the row's hover-out, so it tracks its own hover too.
  const [hovered, setHovered] = useState(false);
  const visible = !HAS_HOVER || rowHovered || hovered;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(disclosure.expanded ? disclosure.labels.collapse : disclosure.labels.expand, { name })}
      accessibilityState={{ expanded: disclosure.expanded }}
      onPress={(event) => {
        (event as { stopPropagation?: () => void }).stopPropagation?.();
        disclosure.onToggle();
      }}
      onHoverIn={() => {
        setHovered(true);
        hover?.enter();
      }}
      onHoverOut={() => {
        setHovered(false);
        hover?.leave();
      }}
      hitSlop={4}
      style={({ pressed }) => ({
        position: "absolute",
        // Every React Native Web view is positioned, so the row content drawn after this would cover it.
        zIndex: 1,
        left: HAS_HOVER ? left : Math.max(0, left - DISCLOSURE_WIDTH - 2),
        top,
        width: HAS_HOVER ? STATUS_SLOT_SIZE : DISCLOSURE_WIDTH,
        height,
        alignItems: "center",
        justifyContent: "center",
        opacity: !visible ? 0 : pressed ? 0.6 : 1,
      })}
    >
      <Icon
        name={disclosure.expanded ? "ChevronDown" : "ChevronRight"}
        color={theme.colors.foregroundMuted}
        size={12}
      />
    </Pressable>
  );
}

/** Line 2 of a pinned row: the project joins it when the project field is hidden. */
function pinnedLine2(settings: DisplaySettings): RowField[] {
  if (settings.fields.project !== "hidden") return fieldsOnLine(settings, "line2");
  return fieldsOnLine({ ...settings, fields: { ...settings.fields, project: "line2" } }, "line2");
}

interface HoverReport {
  enter(): void;
  leave(): void;
}

/** A 28pt square icon button, the same size and right edge as the heading and view header buttons. */
function ActionButton({
  icon,
  label,
  color,
  onPress,
  hover,
  theme,
  children,
}: {
  icon: string;
  label: string;
  color: string;
  onPress(event: unknown): void;
  hover: HoverReport;
  theme: PluginTheme;
  children?: ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onHoverIn={() => {
        setHovered(true);
        hover.enter();
      }}
      onHoverOut={() => {
        setHovered(false);
        hover.leave();
      }}
      onPress={(event) => {
        (event as { stopPropagation?: () => void }).stopPropagation?.();
        onPress(event);
      }}
      hitSlop={4}
      style={({ pressed }) => ({
        minWidth: ACTION_SIZE,
        height: ACTION_SIZE,
        marginVertical: -3,
        paddingHorizontal: children ? 6 : 0,
        borderRadius: 6,
        flexDirection: "row",
        gap: 4,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed || hovered ? theme.colors.border : "transparent",
      })}
    >
      <Icon name={icon} color={color} size={14} />
      {children}
    </Pressable>
  );
}

/**
 * Archive and ⋯, sliding in from past the row's right edge while the row is hovered.
 * When a parent workspace has nested children, Archive routes directly to the safe Archive
 * dialog (`promote children` vs `archive with descendants`) so children are never orphaned.
 */
function HoverActions({
  reference,
  name,
  pinned,
  requiresSafeArchive,
  onRequestSafeArchive,
  onMenu,
  hover,
  theme,
  metrics,
}: {
  reference: WorkspaceRef;
  name: string;
  /** Whether the workspace is pinned now; the Pin button toggles it. */
  pinned: boolean;
  requiresSafeArchive: boolean;
  onRequestSafeArchive?: (reference: WorkspaceRef, event: unknown) => void;
  /** `event` is the ⋯ press, to place the menu under the button. */
  onMenu(reference: WorkspaceRef, event: unknown): void;
  hover: HoverReport;
  theme: PluginTheme;
  metrics: DensityMetrics;
}) {
  const t = useT();
  const paseo = usePaseo();
  const toast = useToast();
  const [confirming, setConfirming] = useState(false);
  const slide = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    Animated.timing(slide, { toValue: 1, duration: 140, useNativeDriver: false }).start();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [slide]);
  const archive = (event: unknown) => {
    if (requiresSafeArchive && onRequestSafeArchive) {
      onRequestSafeArchive(reference, event);
      return;
    }
    if (!confirming) {
      setConfirming(true);
      timer.current = setTimeout(() => setConfirming(false), ARCHIVE_CONFIRM_MS);
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    setConfirming(false);
    void archiveInRow(paseo, { ref: reference, title: name }, (message) =>
      toast.show(t("row.archiveFailed", { error: message }), { variant: "error" }),
    );
  };
  return (
    <Animated.View
      style={{
        flexDirection: "row",
        alignItems: "center",
        marginRight: -4,
        opacity: slide,
        transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [ACTION_SIZE * 2, 0] }) }],
      }}
    >
      {CAN_SHOW_INFO_CARD ? (
        // The ⋯ menu lives in the hover card on web and desktop, so the row keeps Pin and Archive.
        <ActionButton
          icon={pinned ? "PinOff" : "Pin"}
          label={t(pinned ? "row.unpin" : "row.pin", { name })}
          color={theme.colors.foregroundMuted}
          onPress={() =>
            void paseo.workspaces
              .ref(reference)
              .setPinned(!pinned)
              .catch((failure: unknown) =>
                toast.show(
                  t("row.pinFailed", { error: failure instanceof Error ? failure.message : String(failure) }),
                  {
                    variant: "error",
                  },
                ),
              )
          }
          hover={hover}
          theme={theme}
        />
      ) : (
        <ActionButton
          icon="Ellipsis"
          label={t("a11y.workspaceActions", { name })}
          color={theme.colors.foregroundMuted}
          onPress={(event) => onMenu(reference, event)}
          hover={hover}
          theme={theme}
        />
      )}
      <ActionButton
        icon="Archive"
        label={confirming ? t("row.archiveConfirmA11y", { name }) : t("row.archive", { name })}
        color={confirming ? theme.colors.statusDanger : theme.colors.foregroundMuted}
        onPress={archive}
        hover={hover}
        theme={theme}
      >
        {confirming ? (
          <Text
            style={{
              color: theme.colors.statusDanger,
              fontSize: metrics.secondaryFontSize,
              lineHeight: metrics.primaryLineHeight,
            }}
          >
            {t("row.archiveConfirm")}
          </Text>
        ) : null}
      </ActionButton>
    </Animated.View>
  );
}

/** Under a row the host refused to archive: what would be lost, and the choice. In select mode the bar has the buttons. */
function ArchiveBlocked({
  reference,
  name,
  warning,
  selecting,
  hover,
  theme,
  metrics,
}: {
  reference: WorkspaceRef;
  name: string;
  warning: ArchiveWarning;
  selecting: boolean;
  hover: HoverReport;
  theme: PluginTheme;
  metrics: DensityMetrics;
}) {
  const t = useT();
  const paseo = usePaseo();
  const toast = useToast();
  const font = { fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight };
  return (
    <View style={{ gap: 4, paddingLeft: STATUS_SLOT_SIZE + DOT_GAP }}>
      <Text style={{ ...font, color: theme.colors.statusDanger }}>{warning.message}</Text>
      {selecting ? null : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginLeft: -6 }}>
          <ActionButton
            icon="Archive"
            label={`${t("workspaceMenu.forceArchive")}: ${name}`}
            color={theme.colors.statusDanger}
            onPress={() =>
              void archiveInRow(paseo, { ref: reference, title: name, warning }, (error) =>
                toast.show(t("row.archiveFailed", { error }), { variant: "error" }),
              )
            }
            hover={hover}
            theme={theme}
          >
            <Text style={{ ...font, color: theme.colors.statusDanger }}>{t("workspaceMenu.forceArchive")}</Text>
          </ActionButton>
          <ActionButton
            icon="X"
            label={`${t("common.cancel")}: ${name}`}
            color={theme.colors.foregroundMuted}
            onPress={() => settleArchive(reference.key)}
            hover={hover}
            theme={theme}
          />
        </View>
      )}
    </View>
  );
}

const EMPTY_EXTENSION_CTX = {
  workspaceKey: "",
  workspaceId: "",
  hostId: "",
  projectKey: "",
  projectName: "",
  title: "",
  branch: null,
  pinned: false,
  metadata: {},
  fdx: EMPTY_FDX_METADATA,
  depth: 0,
  parentWorkspaceKey: null,
  descendantCount: 0,
  localAgentCount: 0,
};

export const WorkspaceRow = memo(function WorkspaceRow({
  reference,
  active,
  navigation,
  theme,
  settings,
  fieldValues = EMPTY_VALUES,
  pinned = false,
  hostTag = null,
  hostColor,
  hostFill = false,
  hostIcon,
  hostShowLabel,
  indent,
  depth = 0,
  pressProps,
  onMenu,
  onRequestSafeArchive,
  disclosure,
  forestNode,
  childrenCollapsed = false,
  onToggleChildren,
  onOpenParentWorkspace,
  simple = false,
  projectInHeading = false,
  selected,
  onSelectPress,
}: {
  reference: WorkspaceRef;
  active: boolean;
  navigation: Navigation;
  theme: PluginTheme;
  settings: DisplaySettings;
  /** Extra field content (for example from richer data feeds); overrides snapshot fields. */
  fieldValues?: RowFieldValues;
  /** In the Pinned section: no project heading above, so the row sits flush and names its project. */
  pinned?: boolean;
  /** Host badge when one project spans several hosts; replaces the old per-heading host tag. */
  hostTag?: string | null;
  /** Host badge text and faded fill color. */
  hostColor?: string;
  hostFill?: boolean;
  /** Paseo's host icon (Lucide name) and whether its badge shows the name. */
  hostIcon?: string;
  hostShowLabel?: boolean;
  /** Left padding; defaults to the indentation setting, or the row padding when pinned. */
  indent?: number;
  /** Levels below the workspace whose agent started it; each level lines the status dot up under the parent's title. */
  depth?: number;
  /** Long-press handling for the row (drag arming on touch). */
  pressProps?: { onLongPress?(): void; onPressOut?(): void; delayLongPress?: number };
  /** Opens the workspace ⋯ actions menu (`event` places the menu under the button). */
  onMenu(reference: WorkspaceRef, event: unknown): void;
  /** Opens the workspace Archive page directly when archiving a parent with nested children. */
  onRequestSafeArchive?(reference: WorkspaceRef, event: unknown): void;
  /** A chevron in the left gutter that shows or hides what the row holds (its local agents). */
  disclosure?: Disclosure;
  /** Orca forest node supplying lineage guides, cross-project/domain badges, rollups, and Extension API context. */
  forestNode?: SidebarForestNode;
  /** Whether this parent workspace's child workspaces are currently collapsed. */
  childrenCollapsed?: boolean;
  /** Toggles expand/collapse of this parent workspace's child workspaces. */
  onToggleChildren?: () => void;
  /** Jumps directly to a cross-project parent workspace from an `adoptedFrom` pill. */
  onOpenParentWorkspace?: (parentRef: WorkspaceRef) => void;
  /** Line 1 only: a nested row, unless Full details on nested rows is on. */
  simple?: boolean;
  /** A project heading above the row names its project. */
  projectInHeading?: boolean;
  /** In select mode: whether the row is selected. Undefined outside select mode. */
  selected?: boolean;
  /** Gets each press first; returns true when it selected the row instead of opening it. */
  onSelectPress?(reference: WorkspaceRef, event: unknown): boolean;
}) {
  const t = useT();
  const hover = useHoverState();
  const hovered = hover.hovered;
  const hasPluginBadges = useHasPluginRowBadges();
  const rowRef = useRef<View>(null);
  const [menuPressed, setMenuPressed] = useState(false);
  const byIndicator = useSidebarIndicator();
  const titleSource = settings.title;
  const workspace = useWorkspace(reference, (item) => ({
    label:
      titleSource === "name"
        ? item.name
        : titleSource === "branch"
        ? item.branch ?? item.title ?? item.name
        : item.title ?? item.name,
    indicator: byIndicator(item),
    kind: item.kind,
    additions: item.diffStat?.additions ?? 0,
    deletions: item.diffStat?.deletions ?? 0,
    archiving: item.archivingAt !== null,
    pinnedNow: item.pinnedAt !== null,
  }));
  const stage = useWorkspaceStage(reference);
  const archiveState = useArchiveState(reference.key);
  const openMenuFromCard = useCallback((event: unknown) => onMenu(reference, event), [onMenu, reference]);
  const snapshot = useWorkspace(reference, selectSnapshotFields);
  const metrics = useMemo(() => densityMetrics(settings, theme.fontSize?.base), [settings, theme.fontSize?.base]);
  const fieldFont = useMemo(
    () => ({ fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight }),
    [metrics],
  );
  const pullRequest = usePullRequestFieldValues(reference, theme, fieldFont, settings.checksDisplay);
  const services = useServiceFieldValues(reference, theme, fieldFont);
  const labels = useLabelFieldValues(snapshot?.labels ?? null, theme, fieldFont);
  const now = useMinuteNow();
  const additions = workspace?.additions ?? 0;
  const deletions = workspace?.deletions ?? 0;
  const values = useMemo<RowFieldValues>(() => {
    const text: RowFieldValues = snapshot ? snapshotFieldText(snapshot, now) : {};
    const diffStats =
      additions > 0 || deletions > 0 ? (
        <DiffStats additions={additions} deletions={deletions} theme={theme} metrics={metrics} />
      ) : null;
    const host =
      hostTag && !forestNode?.crossHost ? (
        <HostTag
          name={hostTag}
          color={hostColor ?? theme.colors.foregroundMuted}
          fill={hostFill}
          icon={hostIcon}
          showLabel={hostShowLabel}
          fontSize={metrics.secondaryFontSize + 1}
          lineHeight={metrics.secondaryLineHeight}
          maxWidth={120}
        />
      ) : null;
    return { ...text, host, diffStats, ...labels, ...pullRequest, ...services, ...fieldValues };
  }, [
    snapshot,
    now,
    additions,
    deletions,
    hostTag,
    forestNode?.crossHost,
    hostColor,
    hostFill,
    hostIcon,
    hostShowLabel,
    theme,
    metrics,
    labels,
    pullRequest,
    services,
    fieldValues,
  ]);
  const lastActivity = settings.showLastActivity && snapshot ? lastActivityText(snapshot, now, t) : null;
  const line2 = simple ? [] : pinned && !projectInHeading ? pinnedLine2(settings) : fieldsOnLine(settings, "line2");
  const line3 = simple ? [] : fieldsOnLine(settings, "line3");
  const shows = useMemo<RowShows>(() => {
    const fields = new Set<RowField>([...line2, ...line3]);
    return {
      fields,
      host: hostTag !== null && fields.has("host"),
      project: projectInHeading || fields.has("project"),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line2.join(), line3.join(), hostTag, projectInHeading]);

  const extensionCtx = useMemo(
    () => (forestNode ? buildExtensionContext(forestNode) : EMPTY_EXTENSION_CTX),
    [forestNode],
  );
  const rawExtensionMeta = useWorkspaceMetaItems(extensionCtx);
  const extensionMeta = forestNode ? rawExtensionMeta : EMPTY_META_ITEMS;
  const openContextMenu = useCallback((event: unknown) => onMenu(reference, event), [onMenu, reference]);
  useContextMenu(rowRef, openContextMenu, Boolean(workspace && !workspace.archiving && selected === undefined));

  if (!workspace) return null;

  const archiving = workspace.archiving || archiveState?.phase === "archiving";
  const blocked = !archiving && archiveState?.phase === "blocked" ? archiveState.warning : undefined;
  const baseIndent = indent ?? metrics.rowIndent;
  const paddingLeft = workspaceRowPadding({ indent, pinned, depth }, metrics);
  const selecting = selected !== undefined;
  const showHoverActions = HAS_HOVER && hovered && !archiving && !blocked && !selecting;
  const descendantCount = forestNode?.descendantCount ?? 0;
  const hasChildWorkspaces = Boolean(forestNode && forestNode.children.length > 0 && onToggleChildren);
  // Leading hover chevron toggles both local agents and child workspaces together when a row
  // has both: if either is still collapsed, 1 click opens both; only when both are expanded
  // does clicking collapse both.
  const bothExpanded = Boolean(disclosure && disclosure.expanded && !childrenCollapsed);
  const rowDisclosure: Disclosure | undefined =
    hasChildWorkspaces && onToggleChildren && disclosure
      ? {
          expanded: bothExpanded,
          onToggle: () => {
            const nextExpanded = !bothExpanded;
            if (disclosure.expanded !== nextExpanded) disclosure.onToggle();
            if (!childrenCollapsed !== nextExpanded) onToggleChildren();
          },
          labels: {
            expand: "tree.expandRow",
            collapse: "tree.collapseRow",
          },
        }
      : hasChildWorkspaces && onToggleChildren
      ? {
          expanded: !childrenCollapsed,
          onToggle: onToggleChildren,
          labels: {
            expand: "tree.expandChildWorkspaces",
            collapse: "tree.collapseChildWorkspaces",
          },
        }
      : disclosure;
  const ownQuiet = workspace.indicator === "done";
  const showDedicatedChildrenChip = Boolean(
    forestNode && descendantCount > 0 && settings.showChildrenChip && onToggleChildren,
  );
  const showInlineFamilyRollup = Boolean(
    forestNode && descendantCount > 0 && onToggleChildren && !settings.showChildrenChip,
  );

  // Orca lineage metadata pills (cross-project, cross-domain, adoptedFrom, clampedVia).
  const hasHierarchyPills = Boolean(
    forestNode &&
      (forestNode.crossProjectBadge || forestNode.crossDomainBadge || forestNode.adoptedFrom || forestNode.clampedVia),
  );

  const hierarchyPills =
    hasHierarchyPills && forestNode ? (
      <>
        {forestNode.crossProjectBadge ? (
          <MetaPill
            label={forestNode.crossProjectBadge.projectName}
            icon="Square"
            color={theme.colors.foregroundMuted}
            theme={theme}
            fontSize={metrics.secondaryFontSize}
          />
        ) : null}
        {forestNode.crossDomainBadge ? (
          <MetaPill
            label={forestNode.crossDomainBadge.domainId}
            icon="Layers"
            color={theme.colors.foregroundMuted}
            theme={theme}
            fontSize={metrics.secondaryFontSize}
          />
        ) : null}
        {forestNode.adoptedFrom ? (
          <MetaPill
            label={t("hierarchy.adoptedFrom", { name: forestNode.adoptedFrom.parentTitle })}
            icon="ArrowUpRight"
            color={theme.colors.foregroundMuted}
            a11yLabel={t("hierarchy.openParent", { name: forestNode.adoptedFrom.parentTitle })}
            onPress={
              onOpenParentWorkspace
                ? () => {
                    const adopted = forestNode.adoptedFrom!;
                    onOpenParentWorkspace({
                      kind: "workspace",
                      key: adopted.parentWorkspaceKey,
                      hostId: adopted.parentHostId,
                      id: adopted.parentWorkspaceId,
                    });
                  }
                : undefined
            }
            theme={theme}
            fontSize={metrics.secondaryFontSize}
          />
        ) : null}
        {forestNode.clampedVia ? (
          <MetaPill
            label={t("hierarchy.clampedVia", { name: forestNode.clampedVia.immediateParentTitle })}
            icon="CornerDownRight"
            color={theme.colors.foregroundMuted}
            theme={theme}
            fontSize={metrics.secondaryFontSize}
          />
        ) : null}
      </>
    ) : null;

  const line2Badges = extensionMeta.length > 0 ? (
    <ExtensionMetaPills items={extensionMeta} theme={theme} fontSize={metrics.secondaryFontSize} />
  ) : null;
  const rowValues = PluginRowBadges && hasPluginBadges && (line2.includes("pluginBadges") || line3.includes("pluginBadges"))
    ? { ...values, pluginBadges: <PluginRowBadges workspace={reference} theme={theme} /> }
    : values;
  const hasLine2Field = line2.some((field) => rowValues[field] != null && rowValues[field] !== false && rowValues[field] !== "");
  const showStageTrack = settings.showStageTrack && !simple && !pinned && !workspace.pinnedNow;
  const hasLine2 = hasLine2Field || showStageTrack || Boolean(hierarchyPills) || Boolean(line2Badges);
  const hasLine3Field = line3.some((field) => rowValues[field] != null && rowValues[field] !== false && rowValues[field] !== "");
  const hasExtraLines = hasLine2 || hasLine3Field || showDedicatedChildrenChip;
  const childrenSummary =
    showDedicatedChildrenChip && forestNode && onToggleChildren ? (
      <ChildrenSummaryChip
        parentName={workspace.label}
        descendantCount={descendantCount}
        counts={forestNode.descendantStatusCounts}
        collapsed={childrenCollapsed}
        onToggle={onToggleChildren}
        theme={theme}
        metrics={metrics}
      />
    ) : null;
  /** The summary sits at the end of the row's last line: line 3, else line 2, else a line of its own. */
  const summaryOn: "line2" | "line3" | "own" | null = !childrenSummary
    ? null
    : hasLine3Field
    ? "line3"
    : hasLine2
    ? "line2"
    : "own";
  const { rowPaddingVertical, rowMinHeight } = rowGeometry(metrics, hasExtraLines);

  return (
    <Pressable
      ref={rowRef}
      accessibilityRole={selecting ? "checkbox" : "button"}
      accessibilityLabel={
        selecting
          ? workspace.label
          : t(archiving ? "a11y.archivingWorkspace" : "a11y.openWorkspace", { name: workspace.label })
      }
      accessibilityState={{ disabled: archiving, busy: archiving, checked: selecting ? selected : undefined }}
      disabled={archiving}
      onPressIn={(event) => {
        const { shift, mod } = pressModifiers(event);
        if (shift || mod) (event as { preventDefault?(): void }).preventDefault?.();
      }}
      onPress={(event) => {
        if (onSelectPress?.(reference, event)) return;
        navigation.openWorkspace(reference);
      }}
      onHoverIn={hover.enter}
      onHoverOut={hover.leave}
      {...pressProps}
      style={{
        minHeight: rowMinHeight,
        paddingVertical: rowPaddingVertical,
        paddingRight: PADDING,
        paddingLeft,
        justifyContent: "center",
        gap: metrics.lineGap,
        overflow: "hidden",
        backgroundColor: (selecting ? selected : active)
          ? theme.colors.surface2
          : hovered
          ? rowHoverColor(theme)
          : "transparent",
        opacity: archiving ? 0.6 : 1,
      }}
    >
      {forestNode ? (
        <LineageGuidesOverlay
          guides={forestNode.guides}
          depth={depth}
          baseIndent={baseIndent}
          rowPaddingVertical={rowPaddingVertical}
          primaryLineHeight={metrics.primaryLineHeight}
          theme={theme}
        />
      ) : null}
      {CAN_SHOW_INFO_CARD && hovered && !archiving && !blocked && !selecting ? (
        <WorkspaceHoverCard
          reference={reference}
          anchor={rowRef}
          shows={shows}
          settings={settings}
          theme={theme}
          stage={stage}
          indicator={workspace.indicator}
          extensionCtx={forestNode ? extensionCtx : null}
          onMenu={openMenuFromCard}
        />
      ) : null}
      {rowDisclosure && !selecting ? (
        <DisclosureButton
          disclosure={rowDisclosure}
          name={workspace.label}
          left={paddingLeft}
          top={rowPaddingVertical}
          height={metrics.primaryLineHeight}
          rowHovered={hovered}
          hover={hover}
          theme={theme}
        />
      ) : null}
      <WorkspaceRowContent
        theme={theme}
        metrics={metrics}
        workspace={workspace}
        values={rowValues}
        lastActivity={lastActivity}
        line2={line2}
        line3={line3}
        stageIndex={stage.index}
        showStageTrack={showStageTrack}
        bright={hovered || active || (forestNode != null && forestNode.familyUrgent !== "idle")}
        summaryOn={summaryOn}
        childrenSummary={childrenSummary}
        hierarchyPills={hierarchyPills}
        line2Badges={line2Badges}
        leading={
          <>
            {archiving ? (
              <View
                style={{
                  width: STATUS_SLOT_SIZE,
                  height: metrics.primaryLineHeight,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <ActivityIndicator
                  size="small"
                  color={theme.colors.foregroundMuted}
                  style={{ transform: [{ scale: 0.6 }] }}
                />
              </View>
            ) : selecting ? (
              <View
                style={{
                  width: STATUS_SLOT_SIZE,
                  height: metrics.primaryLineHeight,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Checkbox checked={selected} theme={theme} />
              </View>
            ) : (
              <View style={{ opacity: rowDisclosure && HAS_HOVER && hovered ? 0 : 1 }}>
                <StatusIndicator
                  indicator={workspace.indicator}
                  kind={workspace.kind}
                  theme={theme}
                  height={metrics.primaryLineHeight}
                />
              </View>
            )}
            {forestNode?.crossHost && hostTag ? (
              <HostTag
                name={hostTag}
                color={hostColor ?? theme.colors.foregroundMuted}
                icon={hostIcon}
                fill={false}
                showLabel={false}
                fontSize={metrics.primaryFontSize + 1}
                lineHeight={metrics.primaryLineHeight}
              />
            ) : null}
          </>
        }
        afterTitle={
          !selecting && showInlineFamilyRollup && forestNode && onToggleChildren ? (
            <InlineFamilyRollup
              parentName={workspace.label}
              descendantCount={descendantCount}
              familyUrgent={forestNode.familyUrgent}
              ownQuiet={ownQuiet}
              collapsed={childrenCollapsed}
              showCount={!settings.showChildrenChip}
              onToggle={onToggleChildren}
              theme={theme}
              fontSize={metrics.secondaryFontSize}
            />
          ) : null
        }
        actions={
          archiving ? (
            <Text
              style={{
                flexShrink: 0,
                color: theme.colors.foregroundMuted,
                fontSize: metrics.secondaryFontSize,
                lineHeight: metrics.primaryLineHeight,
              }}
            >
              {t("row.archiving")}
            </Text>
          ) : showHoverActions ? (
            <HoverActions
              reference={reference}
              name={workspace.label}
              pinned={workspace.pinnedNow}
              requiresSafeArchive={descendantCount > 0}
              onRequestSafeArchive={onRequestSafeArchive}
              onMenu={onMenu}
              hover={hover}
              theme={theme}
              metrics={metrics}
            />
          ) : null
        }
        menu={
          HAS_HOVER ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("a11y.workspaceActions", { name: workspace.label })}
              onPressIn={() => setMenuPressed(true)}
              onPressOut={() => setMenuPressed(false)}
              onPress={(event) => {
                (event as { stopPropagation?: () => void }).stopPropagation?.();
                onMenu(reference, event);
              }}
              disabled={archiving}
              hitSlop={6}
              style={{
                width: ACTION_SIZE,
                height: ACTION_SIZE,
                marginRight: -4,
                marginVertical: -3,
                borderRadius: 6,
                alignItems: "center",
                justifyContent: "center",
                opacity: archiving ? 0 : 1,
                backgroundColor: menuPressed ? theme.colors.border : "transparent",
              }}
            >
              <Icon name="Ellipsis" color={theme.colors.foregroundMuted} size={14} />
            </Pressable>
          )
        }
      />
      {blocked ? (
        <ArchiveBlocked
          reference={reference}
          name={workspace.label}
          warning={blocked}
          selecting={selecting}
          hover={hover}
          theme={theme}
          metrics={metrics}
        />
      ) : null}
    </Pressable>
  );
});

export function rowGeometry(metrics: DensityMetrics, hasExtraLines: boolean) {
  const rowPaddingVertical = hasExtraLines ? metrics.rowPaddingVertical : Math.min(metrics.rowPaddingVertical, 3);
  const rowMinHeight = hasExtraLines
    ? metrics.rowMinHeight
    : Math.min(metrics.rowMinHeight, metrics.primaryLineHeight + rowPaddingVertical * 2);

  return { rowPaddingVertical, rowMinHeight };
}

/** Pure row layout shared by connected workspaces and the isolated preferences preview. */
export function WorkspaceRowContent({
  theme,
  metrics,
  workspace,
  values,
  line2,
  line3,
  lastActivity,
  stageIndex,
  showStageTrack,
  leading,
  afterTitle,
  actions,
  menu,
  bright,
  hierarchyPills,
  line2Badges,
  summaryOn,
  childrenSummary,
  edit,
}: {
  theme: PluginTheme;
  metrics: DensityMetrics;
  workspace: Pick<import("@getpaseo/plugin").PluginWorkspaceSnapshot, "indicator" | "kind"> & { label: string };
  values: RowFieldValues;
  line2: RowField[];
  line3: RowField[];
  lastActivity: string | null;
  stageIndex: number;
  showStageTrack: boolean;
  leading?: ReactNode;
  afterTitle?: ReactNode;
  actions?: ReactNode;
  menu?: ReactNode;
  bright?: boolean;
  hierarchyPills?: ReactNode;
  line2Badges?: ReactNode;
  summaryOn?: "line2" | "line3" | "own" | null;
  childrenSummary?: ReactNode;
  edit?: FieldEditor;
}) {
  const activity = lastActivity ? (
    <Text
      style={{
        flexShrink: 0,
        color: theme.colors.foregroundMuted,
        fontSize: metrics.secondaryFontSize,
        lineHeight: metrics.primaryLineHeight,
      }}
    >
      {lastActivity}
    </Text>
  ) : null;
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: DOT_GAP }}>
        {leading ?? (
          <StatusIndicator
            indicator={workspace.indicator}
            kind={workspace.kind}
            theme={theme}
            height={metrics.primaryLineHeight}
          />
        )}
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            minWidth: 0,
            color: theme.colors.foreground,
            fontSize: metrics.primaryFontSize,
            lineHeight: metrics.primaryLineHeight,
            fontWeight: "400",
            opacity:
              bright || canMarkRead(workspace.indicator) || workspace.indicator === "needs_input" ? 1 : TITLE_DIM,
          }}
        >
          {workspace.label}
        </Text>
        {afterTitle}
        {actions ?? (activity && edit ? edit("activity", activity, 0) : activity)}
        {menu}
      </View>
      <FieldLine
        edit={edit}
        fields={line2}
        values={values}
        track={
          showStageTrack ? (
            <StageTrack index={stageIndex} color={stageColor(theme, workspace.indicator)} theme={theme} />
          ) : undefined
        }
        leading={hierarchyPills}
        badges={line2Badges}
        trailing={summaryOn === "line2" ? childrenSummary : undefined}
        theme={theme}
        metrics={metrics}
      />
      <FieldLine
        edit={edit}
        fields={line3}
        values={values}
        trailing={summaryOn === "line3" ? childrenSummary : undefined}
        badges={null}
        theme={theme}
        metrics={metrics}
      />
      {summaryOn === "own" ? (
        <FieldLine
          fields={NO_FIELDS}
          values={values}
          trailing={childrenSummary}
          badges={null}
          theme={theme}
          metrics={metrics}
        />
      ) : null}
    </>
  );
}
