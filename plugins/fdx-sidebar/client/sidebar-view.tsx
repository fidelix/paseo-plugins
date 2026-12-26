import { retainedFolders } from "./archive";
import { byStatusTime, byTimeDesc, SORTERS, workspaceSort } from "./workspace-sort";
import { HAS_HOVER } from "./web";
import { orderRoots } from "../shared/order-roots";
import { NO_PROJECT } from "../shared/filters";
import type { PluginProjectSnapshot, PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { useActionHandler, type WorkspaceRef, useHosts, usePaseo, useProjects, useWorkspaces } from "@getpaseo/plugin/client";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { copyText, Icon, useToast } from "@getpaseo/plugin/client/ui";
import { type LayoutChangeEvent, Pressable, ScrollView, Text, View } from "react-native";
import {
  DEFAULT_HOST_COLOR,
  type DisplaySettings,
  LIST_INSET,
  densityMetrics,
  displaySettings,
} from "../shared/display-settings";
import {
  type Filters,
  hasActiveFilters,
  labelKey,
  matchesFilters,
  matchesSearch,
  mergeVisibleOrder,
  normalizeQuery,
  resolveFilters,
} from "../shared/filters";
import {
  type Group,
  groupOfProject,
  parentOf,
  sortByProjectOrder,
  subgroupsOf,
  topGroupOfProject,
  topLevelGroups,
  translateKeys,
} from "../shared/groups";
import { useCollapse, useViewCollapse } from "./collapse";
import { CountChip, CountColumn } from "./count-chip";
import { type Anchor, anchorOf } from "./dropdown";
import { DragBlock, DragHandle, type DragItem, DropIndicator, dragPressProps, useDragController } from "./drag";
import type { DropTarget, TreeRow } from "./drop-target";
import { useDisplaySettings } from "./display-settings";
import { type Appearance, isEmptyAppearance } from "../shared/appearance";
import { withAlpha } from "../shared/colors";
import { useAppearance } from "./appearance";
import {
  AppearanceEditorModal,
  GroupEditorModal,
  GroupHeader,
  HeadingMark,
  headingNameColor,
  hostColorValue,
} from "./group-editor";
import { useT } from "./i18n";
import { useSidebarIndicator } from "./indicator-context";
import { STATUS_ORDER, STATUS_TITLES } from "./workspace-status";
import { HeadingChevron } from "./heading-chevron";
import { paseoHostColor, usePaseoHostAppearance } from "./host-appearance";
import { HostTag } from "./host-tag";
import { useGroups } from "./groups";
import { GroupMenu } from "./group-menu";
import { MoveGroupModal, MoveProjectModal, type ProjectTarget } from "./move-project";
import { NeedsYouSection } from "./needs-you";
import { LegacyHierarchyMigrator } from "./migrate-legacy-hierarchy";
import {
  canReparentWorkspace,
  collectDescendantNodesPostOrder,
  flattenForestNodes,
  getAncestorKeys,
} from "../shared/forest-engine";
import {
  detachWorkspaceToRoot,
  setWorkspaceParentMetadata,
  useRegisterHierarchyActions,
} from "./hierarchy-actions";
import { type SidebarForestNode, useSidebarForest } from "./use-project-forest";
import { ProjectMenu, type ProjectMenuTarget } from "./project-menu";
import { BulkArchiveModal } from "./bulk-archive";
import { applyStoredOrder, moveKey } from "../shared/pinned-order";
import { usePinnedOrder } from "./pinned-order";
import { useWorkspaceOrder } from "./workspace-order";
import { UrgentDot, mostUrgent, useWorkspaceIndicators } from "./urgent-status";
import { indicatorColor } from "./status-indicator";
import { type FilterOptions, SlidersIcon, ViewOptionsModal } from "./view-options";
import { useSectionReveal } from "./reveal";
import { useWorkspaceActivity } from "./workspace-activity";
import { useMinuteNow } from "./snapshot-fields";
import { capSectionItems, cutoffOf } from "../shared/section-cap";
import { useBadgeBridge } from "./badge-bridge";
import { SelectionBar, useWorkspaceSelection } from "./selection";
import { TOOLBAR_CLEARANCE, type ToolbarAction, ViewToolbar } from "./view-toolbar";
import { WorkspaceActionsMenu, type WorkspaceMenuPage } from "./workspace-actions";
import { useProjectIdentities, useWorktreeProjectKeys, WorkspaceDescriptorFeed } from "./workspace-descriptors";
import { TreeWorkspaceRow, useExpandWorkspaceAgents, useLocalAgentSummaries } from "./agent-tree";
import { ProjectIcon } from "./project-icon";
import { TREE_STEP } from "./workspace-row";
import { SearchBox } from "./search-box";
import { ProjectSwitcher, type SwitcherProject } from "./project-switcher";
import { useDomainSettings, useFocus } from "./domains";
import { DomainDropdown, type DomainUi } from "./domain-menu";
import { type Domain, projectDomains, resolveDomainId, visibleDomainSections } from "../shared/domains";
import { buildDomainMetadataPatch, readFdxMetadata } from "../shared/metadata-keys";
import { ensureFdxSidebarApi } from "./extension-api";
import { moreUrgent } from "../shared/forest";
import { useJumpToRow } from "./jump-to-active";
import { OFFICIAL_ROW_BADGES, projectSettingsOpener } from "./paseo-compat";
import { stickyStyle, useContextMenu, useSurfaceBehind } from "./web";

const DEFAULT_SETTINGS: DisplaySettings = displaySettings.device.schema.parse({});
/** Collapse key of the Needs you section, among the status and label section keys. */
const NEEDS_YOU_SECTION = "needs-you";

type Snapshot = PluginWorkspaceSnapshot;

/** Where a workspace's row renders: the Pinned section, a project (inside its groups), or a status/label section. */
type WorkspaceSpot =
  | { kind: "pinned" }
  | { kind: "project"; projectKey: string; groupIds: string[] }
  | { kind: "section"; sectionKey: string };

/** Collapsed parents hiding a spot's row; the shape `expand` takes. */
interface CollapsedParents {
  groups?: string[];
  projects?: string[];
  sections?: string[];
  children?: string[];
  pinned?: boolean;
}

/** Section key for workspaces with no labels; real label keys are trimmed and never empty. */
const UNLABELLED_SECTION = "unlabelled";
const UNGROUPED_KEY = "fdx:all";
const allRows = () => UNGROUPED_KEY;
/** One section per label (deduplicated by label key), or Unlabelled. */
const byLabelSection = (workspace: Snapshot) => {
  const sections = new Map<string, string>();
  for (const name of workspace.labels) {
    const key = labelKey(name);
    if (key && !sections.has(key)) sections.set(key, name.trim());
  }
  // The view names this section at render time, in the app language.
  if (sections.size === 0) return { key: UNLABELLED_SECTION, title: "" };
  return [...sections].map(([key, title]) => ({ key: `label:${key}`, title }));
};

const hideBackground = (workspace: Snapshot) => !workspace.background;
const matchNone = () => false;
const NO_ROWS: readonly TreeRow[] = [];
const NO_DOMAINS: readonly Domain[] = [];
const NO_NODES: readonly SidebarForestNode[] = [];
const byProjectName = (project: PluginProjectSnapshot) => ({ key: project.ref.key, title: project.displayName });
/** Collapse and reveal key of a domain section in focus mode; Unassigned has no heading but folds too. */
const domainSectionKey = (projectKey: string, domainId: string | null) => `domain:${projectKey}:${domainId ?? ""}`;
const byLabel = (workspace: Snapshot) => workspace.labels;
const isPinned = (workspace: Snapshot) => workspace.pinnedAt != null;
const isPinnedForeground = (workspace: Snapshot) => isPinned(workspace) && hideBackground(workspace);
/** Pinned section order, as in Paseo's sidebar: most recently pinned first. */
const byPinnedAt = (a: Snapshot, b: Snapshot) => byTimeDesc(a.pinnedAt, b.pinnedAt) || SORTERS.name(a, b);

/** Heading + and ⋯ buttons always show, on every platform. */
const SHOW_ACTIONS_ALWAYS = true;
/** Gap between a heading's chevron and the next element. */
const HEADING_GAP = 6;
/** Stacking of stuck headings: a group (or Pinned, or a section) heading covers a project heading sliding under it. */
const STICKY_SECTION_Z = 3;
const STICKY_PROJECT_Z = 2;
/** Left padding of every heading, before its chevron: the chevron starts under the search icon. */
const HEADING_INSET = LIST_INSET;

/**
 * Size of a heading's trailing icon buttons (+ and ⋯). Matches the view header buttons, so with the
 * same right padding the ⋯ lines up under the view options button and is easy to tap on touch.
 */
const HEADING_BUTTON = 28;
/** Pulls the buttons into the heading's padding so the larger target keeps the heading height. */
const HEADING_BUTTON_INSET = -3;

/** A heading's trailing icon button. Reports its own hover, since hovering it fires the heading's hover-out on web. */
function HeadingButton({
  icon,
  label,
  visible,
  onPress,
  onHoverChange,
  theme,
  marginLeft,
}: {
  icon: string;
  label: string;
  visible: boolean;
  /** Overrides the heading gap before this button. */
  marginLeft?: number;
  onPress(event: unknown): void;
  onHoverChange(hovered: boolean): void;
  theme: PluginSidebarViewProps["theme"];
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onHoverIn={() => {
        setHovered(true);
        onHoverChange(true);
      }}
      onHoverOut={() => {
        setHovered(false);
        onHoverChange(false);
      }}
      onPress={onPress}
      style={({ pressed }) => ({
        width: HEADING_BUTTON,
        height: HEADING_BUTTON,
        marginVertical: HEADING_BUTTON_INSET,
        marginLeft,
        borderRadius: 6,
        alignItems: "center",
        justifyContent: "center",
        opacity: visible ? 1 : 0,
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
      })}
    >
      <Icon name={icon} color={hovered ? theme.colors.foreground : theme.colors.foregroundMuted} size={14} />
    </Pressable>
  );
}

/** A faint line filling a heading from its title to its trailing items, so sections read apart. */
function HeadingRule({ theme }: { theme: PluginSidebarViewProps["theme"] }) {
  return <View style={{ flex: 1, minWidth: 12, height: 1, marginHorizontal: 4, backgroundColor: withAlpha(theme.colors.foreground, 0.08) }} />;
}

/**
 * A project heading: collapse chevron, plugin icon, name (tinted by its color), optional host tag, workspace count, then + (new workspace)
 * and ⋯ (menu) buttons, always shown.
 */
function ProjectHeader({
  title,
  appearance,
  hostTag,
  hostColor,
  hostFill,
  collapsed,
  count,
  status,
  tight,
  onToggle,
  onNewWorkspace,
  onMenu,
  pressProps,
  icon,
  theme,
  fontSize,
  lineHeight,
}: {
  title: string;
  /** Plugin icon and color for the project; none keeps the muted default. */
  appearance: Appearance;
  /** Host label shown after the name when projects span several hosts; null hides it. */
  hostTag: string | null;
  /** Host tag text, icon, and faded fill color. */
  hostColor: string;
  /** Draw the faded fill behind the host tag; off for the "none" color. */
  hostFill: boolean;
  /** Directly under a group heading: less space above. */
  tight: boolean;
  collapsed: boolean;
  /** Workspaces in the project; null hides the count. */
  count: number | null;
  /** Shown while collapsed: the most urgent workspace status in the project. */
  status: WorkspaceIndicator | null;
  onToggle(): void;
  /** Starts Paseo's new workspace flow for the project; null hides the + button. */
  onNewWorkspace: (() => void) | null;
  onMenu(event: unknown): void;
  /** Long-press handling for the heading (drag arming on touch). */
  pressProps?: { onLongPress?(): void; onPressOut?(): void; delayLongPress?: number };
  /** The project's own icon, shown when no plugin icon or color is set. */
  icon: ReactNode;
  theme: PluginSidebarViewProps["theme"];
  fontSize: number;
  lineHeight: number;
}) {
  const t = useT();
  const [hovered, setHovered] = useState(false);
  const [buttonHovered, setButtonHovered] = useState(false);
  const headerRef = useRef<View>(null);
  useContextMenu(headerRef, onMenu);
  const showActions = SHOW_ACTIONS_ALWAYS || hovered || buttonHovered;
  return (
    <Pressable
      ref={headerRef}
      accessibilityRole="button"
      accessibilityLabel={t(collapsed ? "a11y.expandProject" : "a11y.collapseProject", { name: title })}
      accessibilityState={{ expanded: !collapsed }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onToggle}
      {...pressProps}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: HEADING_GAP,
        paddingLeft: HEADING_INSET,
        paddingRight: 4,
        paddingTop: tight ? 2 : 4,
        paddingBottom: 4,
      }}
    >
      <HeadingChevron collapsed={collapsed} visible={hovered || buttonHovered} theme={theme} size={fontSize}>
        {appearance.icon || appearance.color ? <HeadingMark appearance={appearance} theme={theme} fontSize={fontSize} /> : icon}
      </HeadingChevron>
      <Text
        numberOfLines={1}
        style={{
          flexShrink: 1,
          minWidth: 0,
          color: headingNameColor(appearance, theme, theme.colors.foregroundMuted),
          fontSize,
          lineHeight,
          fontWeight: "500",
        }}
      >
        {title}
      </Text>
      {hostTag ? (
        <View
          style={{
            flexShrink: 1,
            maxWidth: "45%",
            flexDirection: "row",
            alignItems: "center",
            gap: 3,
            paddingHorizontal: 5,
            borderRadius: 4,
            overflow: "hidden",
          }}
        >
          {/* Faded fill: the host color at low opacity, behind the content. */}
          {hostFill ? (
            <View
              style={{
                position: "absolute",
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                backgroundColor: hostColor,
                opacity: 0.15,
              }}
            />
          ) : null}
          <Icon name="Server" color={hostColor} size={fontSize - 3} />
          <Text numberOfLines={1} style={{ flexShrink: 1, color: hostColor, fontSize: fontSize - 2, lineHeight }}>
            {hostTag}
          </Text>
        </View>
      ) : null}
      <HeadingRule theme={theme} />
      {collapsed ? <UrgentDot indicator={status} theme={theme} /> : null}
      {count === null ? null : <CountChip count={count} theme={theme} />}
      {onNewWorkspace ? (
        <HeadingButton
          icon="Plus"
          label={t("a11y.newWorkspaceIn", { name: title })}
          visible={showActions}
          // Tight cluster: 2px after the count.
          marginLeft={2 - HEADING_GAP}
          onPress={onNewWorkspace}
          onHoverChange={setButtonHovered}
          theme={theme}
        />
      ) : null}
      <HeadingButton
        icon="Ellipsis"
        label={t("a11y.projectActions", { name: title })}
        visible={showActions}
        // 2px after +, as between the view header buttons: the + sits under the new group button.
        marginLeft={onNewWorkspace ? 2 - HEADING_GAP : undefined}
        onPress={onMenu}
        onHoverChange={setButtonHovered}
        theme={theme}
      />
    </Pressable>
  );
}

/**
 * A domain heading in project mode: its icon (a collapse chevron while hovered), name, and a faint rule; ⋯ shows
 * while hovered. Collapsed, the rule ends in the most urgent status of the domain's workspaces.
 */
function DomainHeader({
  domain,
  collapsed,
  status,
  dropHighlighted = false,
  onLayout,
  onToggle,
  onMenu,
  theme,
  fontSize,
  lineHeight,
}: {
  domain: Domain;
  collapsed: boolean;
  status: WorkspaceIndicator | null;
  dropHighlighted?: boolean;
  onLayout?(event: LayoutChangeEvent): void;
  onToggle(): void;
  onMenu(event: unknown): void;
  theme: PluginSidebarViewProps["theme"];
  fontSize: number;
  lineHeight: number;
}) {
  const t = useT();
  const [hovered, setHovered] = useState(false);
  const [buttonHovered, setButtonHovered] = useState(false);
  const headerRef = useRef<View>(null);
  useContextMenu(headerRef, onMenu);
  const showActions = !dropHighlighted && (hovered || buttonHovered || !HAS_HOVER);
  const labelColor = dropHighlighted ? theme.colors.accent : theme.colors.foregroundMuted;
  return (
    <Pressable
      ref={headerRef}
      accessibilityRole="button"
      accessibilityLabel={t(collapsed ? "domains.expand" : "domains.collapse", { name: domain.label })}
      accessibilityState={{ expanded: !collapsed }}
      onLayout={onLayout}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onToggle}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: HEADING_GAP,
        paddingLeft: HEADING_INSET,
        paddingRight: 4,
        paddingTop: 10,
        paddingBottom: 4,
      }}
    >
      <HeadingChevron collapsed={collapsed} visible={!dropHighlighted && (hovered || buttonHovered)} theme={theme} size={fontSize}>
        {domain.icon ? (
          <Text style={{ fontSize: fontSize - 1, lineHeight }}>{domain.icon}</Text>
        ) : (
          <Icon name="Layers" color={labelColor} size={fontSize - 1} />
        )}
      </HeadingChevron>
      <Text
        numberOfLines={1}
        style={{
          flexShrink: 1,
          minWidth: 0,
          color: labelColor,
          fontSize,
          lineHeight,
          fontWeight: dropHighlighted ? "600" : "500",
        }}
      >
        {domain.label}
      </Text>
      <HeadingRule theme={theme} />
      {collapsed && !dropHighlighted ? <UrgentDot indicator={status} theme={theme} /> : null}
      <HeadingButton
        icon="Ellipsis"
        label={t("domains.actions", { name: domain.label })}
        visible={showActions}
        onPress={onMenu}
        onHoverChange={setButtonHovered}
        theme={theme}
      />
    </Pressable>
  );
}

/** A small muted line under a capped section, in the title column, that reveals the workspaces the cap hides. */
function ShowMoreRow({
  count,
  label: customLabel,
  onPress,
  theme,
  metrics,
}: {
  count: number;
  /** Replaces "Show N more", as for the 5-day fold in project mode. */
  label?: string;
  onPress(): void;
  theme: PluginSidebarViewProps["theme"];
  metrics: ReturnType<typeof densityMetrics>;
}) {
  const t = useT();
  const [hovered, setHovered] = useState(false);
  const color = hovered ? theme.colors.foreground : theme.colors.foregroundMuted;
  const label = customLabel ?? t("common.showMore", { count });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        paddingTop: 2,
        paddingBottom: 6,
        paddingRight: 12,
        paddingLeft: metrics.rowIndent + TREE_STEP,
      }}
    >
      <Text style={{ color, fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight }}>{label}</Text>
    </Pressable>
  );
}

/** Fills a project with no rows (for example, all its workspaces are pinned): a muted "New workspace" row. */
function NewWorkspaceRow({
  onPress,
  theme,
  metrics,
}: {
  onPress(): void;
  theme: PluginSidebarViewProps["theme"];
  metrics: ReturnType<typeof densityMetrics>;
}) {
  const t = useT();
  const [hovered, setHovered] = useState(false);
  const color = hovered ? theme.colors.foreground : theme.colors.foregroundMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("common.newWorkspace")}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        minHeight: metrics.rowMinHeight,
        paddingVertical: metrics.rowPaddingVertical,
        paddingRight: 12,
        paddingLeft: metrics.rowIndent,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
      }}
    >
      <Icon name="Plus" color={color} size={metrics.secondaryFontSize} />
      <Text style={{ color, fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight }}>
        {t("common.newWorkspace")}
      </Text>
    </Pressable>
  );
}

/**
 * The Pinned section heading: collapse chevron, plugin icon, title (tinted by its color), count, and a
 * ⋯ button that opens the Pinned icon and color editor (always shown).
 */
function PinnedHeader({
  appearance,
  collapsed,
  count,
  quiet = false,
  onToggle,
  onMenu,
  theme,
  fontSize,
  lineHeight,
}: {
  appearance: Appearance;
  collapsed: boolean;
  count: number;
  /** Project mode: no count, and ⋯ only while hovered. */
  quiet?: boolean;
  onToggle(): void;
  onMenu(event: unknown): void;
  theme: PluginSidebarViewProps["theme"];
  fontSize: number;
  lineHeight: number;
}) {
  const t = useT();
  const [hovered, setHovered] = useState(false);
  const [buttonHovered, setButtonHovered] = useState(false);
  const headerRef = useRef<View>(null);
  useContextMenu(headerRef, onMenu);
  const showActions = (SHOW_ACTIONS_ALWAYS && !quiet) || hovered || buttonHovered || !HAS_HOVER;
  return (
    <Pressable
      ref={headerRef}
      accessibilityRole="button"
      accessibilityLabel={t(collapsed ? "a11y.expandPinned" : "a11y.collapsePinned")}
      accessibilityState={{ expanded: !collapsed }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onToggle}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: HEADING_GAP,
        paddingLeft: HEADING_INSET,
        paddingRight: 4,
        paddingTop: 8,
        paddingBottom: 4,
      }}
    >
      <HeadingChevron collapsed={collapsed} visible={hovered || buttonHovered} theme={theme} size={fontSize}>
        <HeadingMark appearance={appearance} theme={theme} fontSize={fontSize} />
      </HeadingChevron>
      <Text
        numberOfLines={1}
        style={{
          flexShrink: 1,
          minWidth: 0,
          color: headingNameColor(appearance, theme, theme.colors.foregroundMuted),
          fontSize,
          lineHeight,
          fontWeight: "500",
        }}
      >
        {t("pinned.title")}
      </Text>
      <HeadingRule theme={theme} />
      {/* Same column as group counts: centered under the new group button. */}
      {quiet ? null : <CountColumn count={count} theme={theme} marginRight={2 - HEADING_GAP} />}
      <HeadingButton
        icon="Ellipsis"
        label={t("pinned.edit")}
        visible={showActions}
        onPress={onMenu}
        onHoverChange={setButtonHovered}
        theme={theme}
      />
    </Pressable>
  );
}

/** A status or label section heading: chevron, status dot or tag icon, title, and count. */
function SectionHeader({
  title,
  indicator,
  collapsed,
  count,
  onToggle,
  theme,
  fontSize,
  lineHeight,
}: {
  title: string;
  /** Status sections lead with their status dot; label sections with a tag icon. */
  indicator: WorkspaceIndicator | null;
  collapsed: boolean;
  count: number;
  onToggle(): void;
  theme: PluginSidebarViewProps["theme"];
  fontSize: number;
  lineHeight: number;
}) {
  const t = useT();
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(collapsed ? "a11y.expandSection" : "a11y.collapseSection", { name: title })}
      accessibilityState={{ expanded: !collapsed }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPress={onToggle}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: HEADING_GAP,
        paddingLeft: HEADING_INSET,
        // Leaves the ⋯ column of other headings empty, so counts line up with group and Pinned counts.
        paddingRight: 4 + HEADING_BUTTON + 2,
        paddingTop: 8,
        paddingBottom: 4,
      }}
    >
      <HeadingChevron collapsed={collapsed} visible={hovered} theme={theme} size={fontSize}>
        {indicator ? (
          <View style={{ width: fontSize, alignItems: "center" }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: indicatorColor(theme, indicator) }} />
          </View>
        ) : (
          <Icon name="Tag" color={theme.colors.foregroundMuted} size={fontSize} />
        )}
      </HeadingChevron>
      <Text
        numberOfLines={1}
        style={{ flexShrink: 1, minWidth: 0, color: theme.colors.foregroundMuted, fontSize, lineHeight, fontWeight: "500" }}
      >
        {title}
      </Text>
      <HeadingRule theme={theme} />
      <CountColumn count={count} theme={theme} />
    </Pressable>
  );
}

/** Paseo's filter empty state: shown when the filters hide every workspace, with a Clear filters button. */
function FilterEmptyState({ onClear, theme }: { onClear(): void; theme: PluginSidebarViewProps["theme"] }) {
  const t = useT();
  const [hovered, setHovered] = useState(false);
  return (
    <View
      style={{
        paddingHorizontal: 12,
        paddingVertical: 8,
      }}
    >
      <View style={{ gap: 4 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 18 }}>{t("empty.title")}</Text>
      </View>
      <View style={{ flexDirection: "row", marginTop: 4 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("empty.clear")}
          onPress={onClear}
          onHoverIn={() => setHovered(true)}
          onHoverOut={() => setHovered(false)}
          style={({ pressed }) => ({
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: 6,
            backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
          })}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 18 }}>{t("empty.clear")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** The descriptor feed sits above the body, so the body can read project identities from it. */
export function FdxSidebarView(props: PluginSidebarViewProps) {
  const hosts = useHosts();
  return (
    <WorkspaceDescriptorFeed hosts={hosts}>
      <LegacyHierarchyMigrator />
      <SidebarBody {...props} />
    </WorkspaceDescriptorFeed>
  );
}

function SidebarBody({ active, navigation, theme }: PluginSidebarViewProps) {
  const t = useT();
  const { state, filters: storedFilters, clearFilters, setOption } = useDisplaySettings();
  const settings = state.status === "ready" ? state.values : DEFAULT_SETTINGS;
  const openProjectSettings = useMemo(() => projectSettingsOpener(navigation), [navigation]);
  /**
   * Paseo joins the same project across hosts by the shared project key from each host's project list
   * (not on the plugin snapshot). Map the host-qualified project ref keys used by saved settings to
   * that shared key, falling back to the ref key until the project lists arrive.
   */
  const identityByProjectKey = useProjectIdentities();
  const worktreeProjectKeys = useWorktreeProjectKeys();
  const identityOfKey = useCallback((key: string) => identityByProjectKey.get(key) ?? key, [identityByProjectKey]);
  const identityOf = useCallback((workspace: Snapshot) => workspace.project ? identityOfKey(workspace.project.key) : NO_PROJECT, [identityOfKey]);
  /** Every host-qualified key that maps to a shared project key, for reading settings saved before the switch. */
  const aliasesByIdentity = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const [legacy, identity] of identityByProjectKey) {
      const aliases = map.get(identity) ?? [];
      aliases.push(legacy);
      map.set(identity, aliases);
    }
    return map;
  }, [identityByProjectKey]);
  /** Every project Paseo lists, with its name, preferring primary projects over stray worktree project entries. */
  const projectNames = useProjects({ groupBy: byProjectName });
  const titleByIdentity = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of projectNames) {
      const rawKey = String(group.key);
      if (worktreeProjectKeys.has(rawKey)) continue;
      const key = identityOfKey(rawKey);
      if (!map.has(key) && group.title) map.set(key, group.title);
    }
    for (const group of projectNames) {
      const key = identityOfKey(String(group.key));
      if (!map.has(key) && group.title) map.set(key, group.title);
    }
    return map;
  }, [projectNames, identityOfKey, worktreeProjectKeys]);
  const groupByProject = useCallback(
    (workspace: Snapshot) => {
      const key = identityOf(workspace);
      return { key, title: titleByIdentity.get(key) ?? workspace.projectDisplayName ?? t("common.noProject") };
    },
    [identityOf, titleByIdentity, t],
  );
  const { groups: groupsDoc, moveProject, reorderGroup, setProjectOrder: setProjectsOrder } = useGroups(identityOfKey);
  const collapse = useCollapse(identityOfKey);
  /** Search query, kept in memory only (not saved). */
  const [query, setQuery] = useState("");
  /** The search bar was just turned on from the toolbar, so its input takes focus. */
  const [searchJustOpened, setSearchJustOpened] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const search = settings.showSearch ? normalizeQuery(query) : "";
  const searching = search !== "";
  /** undefined: editor closed; null: creating; a group: editing it. */
  const [editing, setEditing] = useState<Group | null | undefined>(undefined);
  /** When creating (`editing` null): the top-level group the new group goes under, or null for a top-level group. */
  const [newGroupParentId, setNewGroupParentId] = useState<string | null>(null);
  const newGroup = (parentId: string | null = null) => {
    setNewGroupParentId(parentId);
    setEditing(null);
  };
  const [movingGroup, setMovingGroup] = useState<Group | null>(null);
  const [moving, setMoving] = useState<ProjectTarget | null>(null);
  const [archivingMany, setArchivingMany] = useState<ProjectTarget | null>(null);
  const [projectMenu, setProjectMenu] = useState<ProjectMenuTarget | null>(null);
  const [groupMenuId, setGroupMenuId] = useState<string | null>(null);
  const [menuState, setMenuState] = useState<{ ref: WorkspaceRef; page: WorkspaceMenuPage } | null>(null);
  const paseo = usePaseo();
  const toast = useToast();
  const folders = useSyncExternalStore(retainedFolders.subscribe, retainedFolders.read, retainedFolders.read);
  const localAgentSummaries = useLocalAgentSummaries();
  /** The ⋯ button the open workspace, project, or group menu drops from. */
  const [menuAnchor, setMenuAnchor] = useState<Anchor | null>(null);
  const openMenuAt = useCallback((event: unknown, open: () => void) => {
    anchorOf(event, (anchor) => {
      setMenuAnchor(anchor);
      open();
    });
  }, []);
  const openWorkspaceMenu = useCallback(
    (reference: WorkspaceRef, event: unknown) =>
      openMenuAt(event, () => setMenuState({ ref: reference, page: "menu" })),
    [openMenuAt],
  );
  const openWorkspaceSafeArchive = useCallback(
    (reference: WorkspaceRef, event: unknown) =>
      openMenuAt(event, () => setMenuState({ ref: reference, page: "archive" })),
    [openMenuAt],
  );
  /** The heading whose plugin icon and color are being edited, or null when the editor is closed. */
  const [editingAppearance, setEditingAppearance] = useState<{ kind: "project"; project: ProjectTarget } | { kind: "pinned" } | null>(null);
  const {
    state: appearanceState,
    projectAppearance,
    pinnedAppearance,
    setProjectAppearance,
    setPinnedAppearance,
  } = useAppearance();
  const hosts = useHosts();
  const byIndicator = useSidebarIndicator();
  const sortRows = useMemo(() => workspaceSort(settings.sort, byIndicator), [settings.sort, byIndicator]);
  const backgroundWhere = settings.showBackground ? undefined : hideBackground;
  const pinnedBackgroundWhere = settings.showBackground ? isPinned : isPinnedForeground;
  /** Before filters: the filter options, "were there workspaces at all", and full orders for drags made while filtered. */
  const unfiltered = useWorkspaces({ where: backgroundWhere, orderBy: sortRows, groupBy: groupByProject });
  const unfilteredPinned = useWorkspaces({ where: pinnedBackgroundWhere, orderBy: byPinnedAt });
  const labelGroups = useWorkspaces({ where: backgroundWhere, groupBy: byLabel });
  /** Labels in use, deduplicated across hosts by label key. */
  const labelOptions = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const group of labelGroups) {
      const key = labelKey(group.key);
      if (key && !byKey.has(key)) byKey.set(key, group.title ?? group.key);
    }
    return [...byKey].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [labelGroups]);
  const { filters, projectOptions, pendingFilters, savedFilters } = useMemo(() => {
    const hostIds = new Set(hosts.map((host) => host.serverId));
    const activeHosts = storedFilters.hosts.filter((id) => hostIds.has(id));
    // As in Paseo, the project choices are narrowed by the host filter.
    const projectOptions: FilterOptions["projects"] = unfiltered
      .filter(project => activeHosts.length === 0 || project.items.some(ref => activeHosts.includes(ref.hostId)))
      .map(project => ({ key: String(project.key), title: project.title ?? String(project.key),
        hostId: project.items.find(ref => activeHosts.includes(ref.hostId))?.hostId ?? project.items[0]?.hostId ?? "" }))
      .sort((a, b) => a.title.localeCompare(b.title));
    const savedFilters = { ...storedFilters, projects: translateKeys(storedFilters.projects, identityOfKey) };
    const filters: Filters = resolveFilters(
      savedFilters,
      {
        hosts: hostIds,
        projects: new Set(projectOptions.map((project) => project.key)),
        labels: new Set(labelOptions.map((label) => label.key)),
      },
    );
    const pendingFilters =
      filters.hosts.length < storedFilters.hosts.length ||
      filters.projects.length < storedFilters.projects.length ||
      filters.labels.length < storedFilters.labels.length;
    return { filters, projectOptions, pendingFilters, savedFilters };
  }, [hosts, storedFilters, unfiltered, labelOptions, identityOfKey]);
  const hostLabels = useMemo(() => new Map(hosts.map((host) => [host.serverId, host.label])), [hosts]);
  const connecting = hosts.length === 0 || hosts.some(host => host.status === "connecting" || host.status === "idle");
  const pending = (pendingFilters && (connecting || hosts.some(host => host.status !== "online"))) ||
    hosts.some(host => storedFilters.hosts.includes(host.serverId) && host.status !== "online");
  const filtersActive = hasActiveFilters(filters) || pending;
  /** Filters or a search narrow the list. */
  const filtered = filtersActive || searching;
  // While searching or filtered, every section with matches starts expanded; collapsing then is in memory only,
  // and the stored collapse state applies again, untouched, once the search and filters are cleared.
  const narrowedCollapse = useViewCollapse(collapse, filtered);
  const matches = useMemo(
    () =>
      filtered
        ? (workspace: Snapshot) =>
            (!filtersActive || matchesFilters(workspace, pending ? savedFilters : filters, identityOf)) &&
            matchesSearch(workspace, search, hostLabels.get(workspace.hostId) ?? workspace.hostId)
        : null,
    [filtered, filtersActive, filters, pending, savedFilters, search, hostLabels, identityOf],
  );
  const where = useMemo(
    () => (matches ? (workspace: Snapshot) => (!backgroundWhere || backgroundWhere(workspace)) && matches(workspace) : backgroundWhere),
    [matches, backgroundWhere],
  );
  const pinnedWhere = useMemo(
    () => (matches ? (workspace: Snapshot) => pinnedBackgroundWhere(workspace) && matches(workspace) : pinnedBackgroundWhere),
    [matches, pinnedBackgroundWhere],
  );
  const grouped = useWorkspaces({ where, orderBy: sortRows, groupBy: groupByProject });
  const pinnedByTime = useWorkspaces({ where: pinnedWhere, orderBy: byPinnedAt });
  /** Visible workspaces by last activity; the first item is the latest one. */
  const latestOrder = useWorkspaces({ where, orderBy: SORTERS.lastActivity, groupBy: allRows });
  const grouping = settings.grouping;
  /** One project owns the sidebar, its workspaces grouped by domain. */
  const focusMode = grouping === "focus";
  /** Project and focus modes list workspaces as project trees; status and label modes as flat sections. */
  const ungrouped = grouping === "ungrouped";
  const projectTree = grouping === "project" || focusMode;
  const reveal = useSectionReveal(`${grouping}:${filtered}`);
  const now = useMinuteNow();
  const activity = useWorkspaceActivity(backgroundWhere);
  /** Section caps are off while searching or filtering, and never apply to status sections. */
  const capped = !filtered && grouping !== "status" && !focusMode;
  /** The open and the latest workspace always show, even past a section's cap. */
  const openKey = active.workspace?.key ?? null;
  const newestKey = latestOrder[0]?.items[0]?.key ?? null;
  const capOptions = useMemo(
    () => ({
      count: capped ? settings.sectionRowLimit : 0,
      cutoff: capped ? cutoffOf(settings.sectionAgeLimitDays, now) : null,
      activity,
      alwaysVisible: new Set([openKey, newestKey].filter((key): key is string => key !== null)),
    }),
    [capped, settings.sectionRowLimit, settings.sectionAgeLimitDays, now, activity, openKey, newestKey],
  );
  /** Collapsing a section also drops its "Show more", so it opens capped again. */
  const viewCollapse = useMemo<typeof narrowedCollapse>(
    () => ({
      ...narrowedCollapse,
      toggle: (kind, id) => {
        if (!narrowedCollapse.isCollapsed(kind, id)) reveal.conceal([id]);
        return narrowedCollapse.toggle(kind, id);
      },
      setCollapsed: (kind, ids, value) => {
        if (value) reveal.conceal(ids);
        return narrowedCollapse.setCollapsed(kind, ids, value);
      },
      setMany: (targets, value) => {
        if (value) reveal.conceal([...(targets.projects ?? []), ...(targets.sections ?? [])]);
        return narrowedCollapse.setMany(targets, value);
      },
    }),
    [narrowedCollapse, reveal],
  );
  const { isCollapsed, toggle, pinnedCollapsed, togglePinned } = viewCollapse;
  /** Status or label sections; matches nothing in project grouping. */
  const sectionGroups = useWorkspaces({
    where: projectTree ? matchNone : where,
    orderBy: grouping === "status" ? byStatusTime : sortRows,
    groupBy: ungrouped ? allRows : grouping === "status" ? byIndicator : byLabelSection,
  });
  const indicators = useWorkspaceIndicators(backgroundWhere);
  const { order: pinnedOrder, setOrder: setPinnedOrder } = usePinnedOrder();
  const pinned = useMemo(
    () => applyStoredOrder(pinnedByTime, pinnedOrder, (reference) => reference.key),
    [pinnedByTime, pinnedOrder],
  );
  const manualSort = settings.manualOrder && (projectTree || ungrouped);
  const { orders: workspaceOrders, setProjectOrder } = useWorkspaceOrder();
  /** Manual workspace orders keyed by the shared project key; old host-qualified entries still apply. */
  const ordersByIdentity = useMemo(() => {
    const next: Record<string, string[]> = {};
    for (const [key, order] of Object.entries(workspaceOrders)) {
      const identity = identityOfKey(key);
      if (!next[identity]) next[identity] = order;
    }
    return next;
  }, [workspaceOrders, identityOfKey]);
  /**
   * As in Paseo's sidebar, pinned workspaces move to the Pinned section and leave their project.
   * The project stays even when all its workspaces are pinned. With "Manual order", each project's
   * stored drag order applies first. While searching, projects whose matches are all pinned hide.
   * Projects follow the stored project order (shared across devices); unlisted ones go last.
   */
  const projects = useMemo(() => {
    const pinnedKeys = new Set(pinned.map((reference) => reference.key));
    const ordered = sortByProjectOrder(grouped, groupsDoc.projectOrder, (project) => String(project.key));
    if (pinnedKeys.size === 0 && !manualSort) return ordered;
    const all = ordered.map((project) => {
      const stored = manualSort ? ordersByIdentity[String(project.key)] : undefined;
      const local = stored ? applyStoredOrder(project.items, stored, reference => reference.key) : project.items;
      const global = ungrouped && manualSort ? ordersByIdentity[UNGROUPED_KEY] : undefined;
      const ordered = global ? applyStoredOrder(local, global, reference => reference.key) : local;
      const items = pinnedKeys.size > 0 ? ordered.filter((reference) => !pinnedKeys.has(reference.key)) : ordered;
      return items === project.items ? project : { ...project, items: [...items] };
    });
    return searching ? all.filter((project) => project.items.length > 0) : all;
  }, [grouped, groupsDoc.projectOrder, pinned, manualSort, ordersByIdentity, searching, ungrouped]);
  /**
   * As in Paseo, pinned workspaces stay in the Pinned section. Status sections follow Paseo's order;
   * label sections are alphabetical with Unlabelled last. Empty sections are left out.
   */
  const flatSections = useMemo(() => {
    if (projectTree || ungrouped) return [];
    const pinnedKeys = new Set(pinned.map((reference) => reference.key));
    const withItems = sectionGroups
      .map((group) => ({ ...group, items: group.items.filter((reference) => !pinnedKeys.has(reference.key)) }))
      .filter((group) => group.items.length > 0);
    if (grouping === "status") {
      return STATUS_ORDER.flatMap((indicator) => {
        const group = withItems.find((entry) => entry.key === indicator);
        return group ? [{ key: `status:${indicator}`, title: t(STATUS_TITLES[indicator]), indicator, items: group.items }] : [];
      });
    }
    return withItems
      .map((group) => ({
        key: group.key,
        title: group.key === UNLABELLED_SECTION ? t("common.unlabelled") : (group.title ?? group.key),
        indicator: null,
        items: group.items,
      }))
      .sort((a, b) =>
        a.key === UNLABELLED_SECTION ? 1 : b.key === UNLABELLED_SECTION ? -1 : a.title.localeCompare(b.title),
      );
  }, [grouping, sectionGroups, pinned, t]);
  const cappedSections = useMemo(
    () =>
      new Map(
        flatSections.map((section) => [
          section.key,
          capSectionItems(section.items, (reference) => [reference.key], { ...capOptions, revealed: reveal.has(section.key) }),
        ]),
      ),
    [flatSections, capOptions, reveal],
  );
  const nesting = settings.nestSubAgents && (projectTree || ungrouped);
  const childrenCollapsedByDefault = settings.childrenCollapsedByDefault;
  const isChildrenCollapsed = viewCollapse.isChildrenCollapsed;
  const toggleChildren = viewCollapse.toggleChildren;

  /** Expanded parent workspace keys so `buildProjectForest` computes accurate downward stems. */
  const expandedChildrenKeys = useMemo(() => {
    const expanded = new Set<string>();
    for (const ref of pinned) {
      if (!isChildrenCollapsed(ref.key, childrenCollapsedByDefault)) expanded.add(ref.key);
    }
    for (const project of projects) {
      for (const ref of project.items) {
        if (!isChildrenCollapsed(ref.key, childrenCollapsedByDefault)) expanded.add(ref.key);
      }
    }
    return expanded;
  }, [pinned, projects, isChildrenCollapsed, childrenCollapsedByDefault]);

  const allProjects = useProjects();
  /** One host's project ref is enough to start a workspace or open the menu for the merged heading; never prefer a stray worktree project over a primary one. */
  const projectRefs = useMemo(() => {
    const map = new Map<string, (typeof allProjects)[number]>();
    for (const reference of allProjects) {
      const key = identityOfKey(reference.key);
      const current = map.get(key);
      const isWorktree = worktreeProjectKeys.has(reference.key);
      const currentIsWorktree = current ? worktreeProjectKeys.has(current.key) : true;
      if (!current) {
        map.set(key, reference);
      } else if (currentIsWorktree && !isWorktree) {
        map.set(key, reference);
      } else if (isWorktree === currentIsWorktree && reference.hostId === active.workspace?.hostId) {
        map.set(key, reference);
      }
    }
    return map;
  }, [allProjects, identityOfKey, worktreeProjectKeys, active.workspace?.hostId]);

  const focus = useFocus(identityOfKey);
  /** The project of the open workspace, pinned ones included. */
  const activeProjectKey = useMemo(() => {
    const key = active.workspace?.key;
    if (!key) return null;
    const group = unfiltered.find((entry) => entry.items.some((item) => item.key === key));
    return group ? String(group.key) : null;
  }, [unfiltered, active.workspace?.key]);
  /** The project that owns the sidebar in project mode: the saved one, else the open workspace's, else the first. */
  const focusKey = useMemo(() => {
    if (!focusMode) return null;
    const known = (key: string | null): key is string =>
      key !== null && (projectRefs.has(key) || unfiltered.some((group) => String(group.key) === key));
    if (known(focus.stored)) return focus.stored;
    if (known(activeProjectKey)) return activeProjectKey;
    return unfiltered[0] ? String(unfiltered[0].key) : ([...projectRefs.keys()][0] ?? null);
  }, [focusMode, focus.stored, activeProjectKey, projectRefs, unfiltered]);
  const { globalForest, forestByProject } = useSidebarForest({
    allWorkspaceGroups: projects,
    buildPerProject: projectTree,
    focusedProject: focusKey,
    pinnedRefs: pinned,
    where,
    indicators,
    identityOfKey,
    maxDepth: settings.maxHierarchyDepth,
    nestEnabled: nesting,
    expandedChildrenKeys,
    now,
  });

  // Keep families intact. Apply the saved per-project order only within that project's
  // slots, so an unrelated project cannot change position when an item is dragged.
  const ungroupedRoots = useMemo(() => {
    if (!ungrouped) return [];
    const ordered = sectionGroups[0]?.items ?? [];
    const roots = orderRoots(globalForest.roots, ordered, settings.manualOrder ? ordersByIdentity : {});
    const saved = settings.manualOrder && ordersByIdentity[UNGROUPED_KEY];
    return saved ? applyStoredOrder(roots, saved, node => node.workspace.key) : roots;
  }, [ungrouped, sectionGroups, globalForest.roots, settings.manualOrder, ordersByIdentity]);

  // Dogfood FDX Sidebar Extension API v1 (`registerWorkspaceAction`) for Orca hierarchy & subagent actions.
  useRegisterHierarchyActions({
    paseo,
    localAgentSummaries,
    getParentProjectKey: (parentWorkspaceKey) =>
      globalForest.nodeByKey.get(parentWorkspaceKey)?.workspace.projectKey ?? null,
    onOpenSetParentPicker: (workspaceKey) => {
      const node = globalForest.nodeByKey.get(workspaceKey);
      if (node) setMenuState({ ref: node.workspace.reference, page: "set-parent" });
    },
    onNotify: (message, variant) => toast.show(message, { variant }),
  });

  const { domainsOf, addDomain, updateDomain, removeDomain, moveDomain } = useDomainSettings();
  const savedDomains = focusKey ? domainsOf(focusKey) : NO_DOMAINS;
  const focusRoots = focusKey ? (forestByProject.get(focusKey)?.roots ?? NO_NODES) : NO_NODES;
  /** Optimistic local domain overrides so drag-and-drop moves land immediately without snap-back flicker. */
  const [optimisticDomains, setOptimisticDomains] = useState<Record<string, string | null>>({});
  const optimisticTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>()).current;
  useEffect(
    () => () => {
      for (const timer of optimisticTimers.values()) clearTimeout(timer);
      optimisticTimers.clear();
    },
    [optimisticTimers],
  );
  useEffect(() => {
    setOptimisticDomains((current) => {
      const keys = Object.keys(current);
      if (keys.length === 0) return current;
      let changed = false;
      const next = { ...current };
      for (const key of keys) {
        const node = globalForest.nodeByKey.get(key);
        if (!node) {
          delete next[key];
          const timer = optimisticTimers.get(key);
          if (timer) {
            clearTimeout(timer);
            optimisticTimers.delete(key);
          }
          changed = true;
          continue;
        }
        const meta = readFdxMetadata(node.workspace.metadata);
        const live = resolveDomainId(meta.domain, node.workspace.branch, savedDomains, meta.domainSource);
        if (live === current[key]) {
          delete next[key];
          const timer = optimisticTimers.get(key);
          if (timer) {
            clearTimeout(timer);
            optimisticTimers.delete(key);
          }
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [globalForest, savedDomains, optimisticTimers]);

  /** Saved domains, then domains agents set that nobody saved; Unassigned is not among them. */
  const shownDomains = useMemo(
    () =>
      projectDomains(
        savedDomains,
        focusRoots.flatMap((node) => {
          const key = node.workspace.key;
          const id =
            key in optimisticDomains ? optimisticDomains[key] : readFdxMetadata(node.workspace.metadata).domain;
          return id ? [id] : [];
        }),
      ),
    [savedDomains, focusRoots, optimisticDomains],
  );
  /**
   * Focus mode rows: Unassigned roots first (no heading), then one section per domain. A family follows its root's
   * domain. A family whose every workspace is idle for over 5 days with nothing pending folds behind one quiet line,
   * unless the open or latest workspace is in it, or a search or filter is on.
   */
  const focusLayout = useMemo(() => {
    const buckets = new Map<string | null, SidebarForestNode[]>([[null, []]]);
    for (const domain of shownDomains) buckets.set(domain.id, []);
    for (const root of focusRoots) {
      const key = root.workspace.key;
      const id =
        key in optimisticDomains
          ? optimisticDomains[key]
          : (() => {
              const meta = readFdxMetadata(root.workspace.metadata);
              return resolveDomainId(meta.domain, root.workspace.branch, savedDomains, meta.domainSource);
            })();
      (buckets.get(id) ?? buckets.get(null))?.push(root);
    }
    const alwaysVisible = capOptions.alwaysVisible;
    const allSections = [null, ...shownDomains.map((domain) => domain.id)].map((domainId) => {
      const key = domainSectionKey(focusKey ?? "", domainId);
      const roots = buckets.get(domainId) ?? [];
      const revealed = filtered || reveal.has(key);
      const keep = (root: SidebarForestNode) =>
        revealed ||
        !root.familyStale ||
        [root, ...collectDescendantNodesPostOrder(root)].some((node) => alwaysVisible.has(node.workspace.key));
      const visible = roots.filter(keep);
      const hidden = roots.filter((root) => !keep(root)).reduce((sum, root) => sum + 1 + root.descendantCount, 0);
      return {
        key,
        domain: domainId === null ? null : (shownDomains.find((domain) => domain.id === domainId) ?? null),
        roots,
        visible,
        hidden,
        urgent: roots.reduce<SidebarForestNode["familyUrgent"]>(
          (best, root) => moreUrgent(best, root.familyUrgent),
          "idle",
        ),
      };
    });
    const sections = visibleDomainSections(allSections);
    const shownRoots = sections.flatMap((section) =>
      section.domain && isCollapsed("sections", section.key) ? [] : section.visible,
    );
    return { sections, shownRoots };
  }, [shownDomains, focusRoots, optimisticDomains, savedDomains, focusKey, capOptions.alwaysVisible, filtered, reveal, isCollapsed]);

  /** Workspace keys of the focused project's roots by domain, for drops between rows. */
  const domainOfRootKey = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const section of focusLayout.sections) {
      for (const root of section.roots) map.set(root.workspace.key, section.domain?.id ?? null);
    }
    return map;
  }, [focusLayout]);
  /** Resolves the current domain id (`null` for Unassigned) for any workspace row (root or nested child). */
  const domainOfWorkspaceKey = useCallback(
    (workspaceKey: string): string | null => {
      let cursor = globalForest.nodeByKey.get(workspaceKey);
      for (let hops = 0; cursor && cursor.parentKey !== null && hops < 16; hops++) {
        cursor = globalForest.nodeByKey.get(cursor.parentKey);
      }
      return cursor ? (domainOfRootKey.get(cursor.workspace.key) ?? null) : null;
    },
    [globalForest, domainOfRootKey],
  );
  /**
   * Extra drop targets shown at the bottom of Focus mode while dragging a workspace: Unassigned (when no
   * Unassigned workspaces are currently shown) and any auto-hidden empty saved domains. Rendering at the bottom
   * avoids shifting existing rows under the cursor when a drag begins.
   */
  const focusDropTray = useMemo(() => {
    if (!focusMode || !focusKey) return [];
    const shownIds = new Set(focusLayout.sections.map((section) => section.domain?.id ?? null));
    const extras: { key: string; domainId: string | null; label: string; icon?: string }[] = [];
    if (!shownIds.has(null)) {
      extras.push({
        key: `${domainSectionKey(focusKey, null)}:tray`,
        domainId: null,
        label: t("domains.unassigned"),
      });
    }
    for (const domain of savedDomains) {
      if (!shownIds.has(domain.id)) {
        extras.push({
          key: `${domainSectionKey(focusKey, domain.id)}:tray`,
          domainId: domain.id,
          label: domain.label,
          icon: domain.icon,
        });
      }
    }
    return extras;
  }, [focusMode, focusKey, focusLayout.sections, savedDomains, t]);
  const [domainUi, setDomainUi] = useState<DomainUi | null>(null);
  const assignDomain = useCallback(
    (workspaceKey: string, domainId: string | null) => {
      const node = globalForest.nodeByKey.get(workspaceKey);
      if (!node) return;
      const prevTimer = optimisticTimers.get(workspaceKey);
      if (prevTimer) clearTimeout(prevTimer);
      setOptimisticDomains((current) => ({ ...current, [workspaceKey]: domainId }));
      optimisticTimers.set(
        workspaceKey,
        setTimeout(() => {
          optimisticTimers.delete(workspaceKey);
          setOptimisticDomains((current) => {
            if (!(workspaceKey in current)) return current;
            const next = { ...current };
            delete next[workspaceKey];
            return next;
          });
        }, 6000),
      );
      void paseo.workspaces
        .ref(node.workspace.reference)
        .setMetadata(buildDomainMetadataPatch({ domainId, source: "user" }))
        .catch((error: unknown) => {
          const timer = optimisticTimers.get(workspaceKey);
          if (timer) {
            clearTimeout(timer);
            optimisticTimers.delete(workspaceKey);
          }
          setOptimisticDomains((current) => {
            if (!(workspaceKey in current)) return current;
            const next = { ...current };
            delete next[workspaceKey];
            return next;
          });
          toast.show(t("domains.assignFailed", { error: error instanceof Error ? error.message : String(error) }), {
            variant: "error",
          });
        });
    },
    [globalForest, optimisticTimers, paseo, toast, t],
  );
  const latestDomainUi = useRef({ focusMode, setDomainUi });
  latestDomainUi.current = { focusMode, setDomainUi };
  useEffect(() => {
    const api = ensureFdxSidebarApi();
    return api.registerWorkspaceAction({
      id: "fdx.domains.moveTo",
      group: "organize",
      order: 20,
      label: t("domains.moveTo"),
      icon: "Layers",
      // A family follows its root's domain, so only roots move; project mode has no domain sections.
      isVisible: (ctx) => latestDomainUi.current.focusMode && ctx.depth === 0,
      onSelect(ctx) {
        latestDomainUi.current.setDomainUi({
          kind: "assign",
          workspaceKey: ctx.workspaceKey,
          title: ctx.title,
          current: ctx.fdx.domain,
        });
      },
    });
  }, [t]);
  const switcherProjects = useMemo((): SwitcherProject[] => {
    const counts = new Map<string, { workspaces: number; waiting: number; running: number; title: string | null }>();
    for (const group of unfiltered) {
      const key = String(group.key);
      const entry = { workspaces: 0, waiting: 0, running: 0, title: group.title ?? null };
      for (const item of group.items) {
        entry.workspaces += 1;
        const indicator = indicators.get(item.key);
        if (indicator === "needs_input") entry.waiting += 1;
        if (indicator === "running" || indicator === "waiting") entry.running += 1;
      }
      counts.set(key, entry);
    }
    const keys = new Set([...projectRefs.keys(), ...counts.keys()]);
    return [...keys].map((key) => {
      const entry = counts.get(key);
      return {
        key,
        title: titleByIdentity.get(key) ?? entry?.title ?? key,
        ref: projectRefs.get(key) ?? null,
        workspaces: entry?.workspaces ?? 0,
        waiting: entry?.waiting ?? 0,
        running: entry?.running ?? 0,
      };
    });
  }, [unfiltered, indicators, projectRefs, titleByIdentity]);

  /** Each project's top-level forest roots within its cap; a nested subtree moves with its root. */
  const cappedProjects = useMemo(
    () =>
      new Map(
        projects.map((project) => {
          const projectKey = String(project.key);
          if (focusMode && projectKey === focusKey) return [projectKey, { visible: focusLayout.shownRoots, hidden: 0 }];
          const roots = forestByProject.get(projectKey)?.roots ?? [];
          return [
            projectKey,
            capSectionItems(
              roots,
              (root) => [
                root.workspace.key,
                ...collectDescendantNodesPostOrder(root).map((child) => child.workspace.key),
              ],
              {
                ...capOptions,
                revealed: reveal.has(projectKey),
              },
            ),
          ];
        }),
      ),
    [projects, forestByProject, capOptions, reveal, focusMode, focusKey, focusLayout],
  );

  /** Every displayed row per project (visible under expanded subtrees), depth first, for drag-and-drop. */
  const projectRows = useMemo(
    () => {
      const lists = ungrouped ? new Map([[UNGROUPED_KEY, { visible: ungroupedRoots }]]) : cappedProjects;
      return new Map(
        [...lists].map(([projectKey, capped]) => [
          projectKey,
          flattenForestNodes(capped.visible, (key) => expandedChildrenKeys.has(key)).map(
            (node): TreeRow => ({
              key: node.workspace.key,
              parentKey: node.parentKey,
              depth: node.depth,
            }),
          ),
        ]),
      );
    },
    [cappedProjects, expandedChildrenKeys, ungrouped, ungroupedRoots],
  );
  /** Full orders, before filters, so a drag made while filtered keeps the hidden items' places. */
  const fullProjectOrder = (projectKey: string): string[] => {
    if (projectKey === UNGROUPED_KEY) {
      const saved = ordersByIdentity[UNGROUPED_KEY] ?? [];
      // Keep offline and filtered rows in their saved positions.
      return [...new Set([...saved, ...(projectRows.get(UNGROUPED_KEY) ?? []).map(row => row.key)])];
    }
    const project = unfiltered.find((entry) => String(entry.key) === projectKey);
    if (!project) return [];
    const pinnedKeys = new Set(unfilteredPinned.map((reference) => reference.key));
    const stored = ordersByIdentity[projectKey];
    const ordered = stored ? applyStoredOrder(project.items, stored, (reference) => reference.key) : project.items;
    return ordered.map((reference) => reference.key).filter((key) => !pinnedKeys.has(key));
  };
  const fullPinnedOrder = () =>
    applyStoredOrder(unfilteredPinned, pinnedOrder, (reference) => reference.key).map((reference) => reference.key);
  /**
   * Top-level groups show in project grouping only; while filtered or searching, groups without a matching
   * project (directly or in a subgroup) are hidden.
   */
  const visibleGroups =
    grouping !== "project"
      ? []
      : filtered
        ? topLevelGroups(groupsDoc).filter((group) =>
            projects.some((project) => topGroupOfProject(groupsDoc, String(project.key))?.id === group.id),
          )
        : topLevelGroups(groupsDoc);
  /** A top-level group's subgroups as shown; while filtered or searching, subgroups without a matching project are hidden. */
  const visibleSubgroups = (groupId: string): Group[] =>
    filtered
      ? subgroupsOf(groupsDoc, groupId).filter((subgroup) =>
          projects.some((project) => groupOfProject(groupsDoc, String(project.key))?.id === subgroup.id),
        )
      : subgroupsOf(groupsDoc, groupId);
  /** Displayed projects of a group, directly in it (not in its subgroups). */
  const membersOf = (groupId: string) =>
    projects.filter((project) => groupOfProject(groupsDoc, String(project.key))?.id === groupId);
  /** Displayed projects of a top-level group, its subgroups included. */
  const allMembersOf = (groupId: string) =>
    projects.filter((project) => topGroupOfProject(groupsDoc, String(project.key))?.id === groupId);
  /** From the project ref: a project whose workspaces are all pinned has no rows left to read a host from. */
  const projectHost = (project: (typeof projects)[number]) =>
    projectRefs.get(String(project.key))?.hostId ?? project.items[0]?.hostId ?? "";
  /** A project can span hosts, so host tags belong on rows whenever workspaces span hosts. */
  const multiHost = (() => {
    if (!settings.showHosts) return false;
    const ids = new Set(unfiltered.flatMap((group) => group.items.map((item) => item.hostId)));
    for (const reference of unfilteredPinned) ids.add(reference.hostId);
    return ids.size > 1;
  })();
  const ungroupedProjects =
    grouping === "project" ? projects.filter((project) => !groupOfProject(groupsDoc, String(project.key))) : [];
  /**
   * With several hosts, ungrouped projects with no saved place cluster by host in configured order (unknown hosts
   * last), after the saved ones; sort is stable. A saved order always wins, or dragging across hosts would snap back.
   */
  if (multiHost) {
    const saved = new Set(groupsDoc.projectOrder);
    const order = new Map(hosts.map((host, index) => [host.serverId, index]));
    const rank = (project: (typeof projects)[number]) =>
      saved.has(String(project.key)) ? -1 : (order.get(projectHost(project)) ?? Number.MAX_SAFE_INTEGER);
    ungroupedProjects.sort((a, b) => rank(a) - rank(b));
  }
  /** Displayed project keys of a group (null: ungrouped). */
  const containerProjectKeys = (groupId: string | null): string[] =>
    groupId === null
      ? ungroupedProjects.map((project) => String(project.key))
      : projects
          .map((project) => String(project.key))
          .filter((key) => groupOfProject(groupsDoc, key)?.id === groupId);
  /** Full project order, before filters, keeping stored keys of projects not listed now (an offline host). */
  const fullProjectsOrder = (): string[] => {
    const stored = new Set(groupsDoc.projectOrder);
    const fresh = sortByProjectOrder(unfiltered, groupsDoc.projectOrder, (project) => String(project.key))
      .map((project) => String(project.key))
      .filter((key) => !stored.has(key));
    return [...groupsDoc.projectOrder, ...fresh];
  };
  const drag = useDragController({
    groupIds: visibleGroups.map((group) => group.id),
    subgroupIds: (groupId) =>
      isCollapsed("groups", groupId) ? [] : visibleSubgroups(groupId).map((subgroup) => subgroup.id),
    parentOf: (groupId) => {
      const group = groupsDoc.groups.find((entry) => entry.id === groupId);
      return group ? (parentOf(groupsDoc, group)?.id ?? null) : null;
    },
    pinnedKeys: globalForest.pinned.map((node) => node.workspace.key),
    projectKeys: containerProjectKeys,
    workspaceRows: (projectKey) => projectRows.get(projectKey) ?? NO_ROWS,
    focusDomains: () => {
      if (!focusMode || !focusKey) return null;
      return {
        projectKey: focusKey,
        zones: [
          ...focusLayout.sections.map((section) => ({
            key: section.key,
            domainId: section.domain?.id ?? null,
            label: section.domain ? section.domain.label : t("domains.unassigned"),
            headerOnly: section.domain !== null && isCollapsed("sections", section.key),
          })),
          ...focusDropTray.map((entry) => ({
            key: entry.key,
            domainId: entry.domainId,
            label: entry.label,
            headerOnly: true,
          })),
        ],
        domainOfWorkspace: domainOfWorkspaceKey,
      };
    },
    maxDepth: settings.maxHierarchyDepth,
    onDrop: (item: DragItem, target: DropTarget) => {
      const commitParentMetadata = (workspaceKey: string, parentKey: string | null) => {
        const childNode = globalForest.nodeByKey.get(workspaceKey);
        if (!childNode) return;
        if (parentKey === null) {
          if (childNode.parentKey !== null) {
            const parentProjectKey = globalForest.nodeByKey.get(childNode.parentKey)?.workspace.projectKey;
            const movedToOtherProject =
              (parentProjectKey && parentProjectKey !== childNode.workspace.projectKey) ||
              (focusMode && focusKey !== null && childNode.workspace.projectKey !== focusKey);
            void detachWorkspaceToRoot(paseo, childNode.workspace.reference)
              .then(() => {
                if (movedToOtherProject) {
                  toast.show(
                    t("hierarchy.detachedToProject", { project: childNode.workspace.projectName }),
                    { variant: "info" },
                  );
                }
              })
              .catch((error: unknown) =>
                toast.show(error instanceof Error ? error.message : String(error), { variant: "error" }),
              );
          }
          return;
        }
        const parentNode = globalForest.nodeByKey.get(parentKey);
        if (!parentNode) return;
        if (!canReparentWorkspace(globalForest, workspaceKey, parentKey, settings.maxHierarchyDepth)) return;
        void setWorkspaceParentMetadata(paseo, childNode.workspace.reference, parentNode.workspace.reference).catch(
          (error: unknown) =>
            toast.show(error instanceof Error ? error.message : String(error), { variant: "error" }),
        );
        if (isChildrenCollapsed(parentKey, childrenCollapsedByDefault)) {
          void viewCollapse.expand({ children: [parentKey] });
        }
      };
      if (item.kind === "workspace" && target.kind === "domain") {
        if (target.willDetach) commitParentMetadata(item.key, null);
        assignDomain(item.key, target.domainId);
        if (target.domainId !== null) {
          const sectionKey = domainSectionKey(item.projectKey, target.domainId);
          if (isCollapsed("sections", sectionKey)) {
            void viewCollapse.expand({ sections: [sectionKey] });
          }
        }
      }
      if (item.kind === "workspace" && target.kind === "nest") {
        commitParentMetadata(item.key, target.parentKey);
      }
      if (item.kind === "workspace" && target.kind === "place") {
        commitParentMetadata(item.key, target.parentKey);
        const targetDomainId =
          focusMode && target.parentKey === null
            ? target.domainId !== undefined
              ? target.domainId
              : (domainOfRootKey.get(item.key) ?? null)
            : undefined;
        if (targetDomainId !== undefined && targetDomainId !== (domainOfRootKey.get(item.key) ?? null)) {
          assignDomain(item.key, targetDomainId);
        }
        // Saves the displayed order with the row moved (pinned rows excluded), which also drops archived workspaces.
        // A spot among siblings needs a saved order, so this turns Manual order on.
        const rows = projectRows.get(item.projectKey) ?? NO_ROWS;
        const keys = rows.map((row) => row.key).filter((key) => key !== item.key);
        let index = target.beforeKey !== null ? keys.indexOf(target.beforeKey) : -1;
        if (index < 0) {
          const siblings = rows.filter(
            (row) =>
              row.parentKey === target.parentKey &&
              row.key !== item.key &&
              (targetDomainId === undefined || (domainOfRootKey.get(row.key) ?? null) === targetDomainId),
          );
          const last = siblings[siblings.length - 1];
          index = last ? keys.indexOf(last.key) + 1 : target.parentKey ? keys.indexOf(target.parentKey) + 1 : keys.length;
        }
        keys.splice(index, 0, item.key);
        void setProjectOrder(item.projectKey, mergeVisibleOrder(fullProjectOrder(item.projectKey), keys));
        if (!settings.manualOrder) void setOption("manualOrder", true);
      }
      if (item.kind === "pinned" && target.kind === "position") {
        const keys = globalForest.pinned.map((node) => node.workspace.key);
        void setPinnedOrder(mergeVisibleOrder(fullPinnedOrder(), moveKey(keys, item.key, target.index)));
      }
      if (item.kind === "group" && target.kind === "position") {
        // The index is among visible groups; place the group among all groups, hidden ones keeping their places.
        const visibleIds = visibleGroups.map((group) => group.id);
        const merged = mergeVisibleOrder(
          groupsDoc.groups.map((group) => group.id),
          moveKey(visibleIds, item.id, target.index),
        );
        void reorderGroup(item.id, merged.indexOf(item.id));
      }
      if (item.kind === "subgroup" && target.kind === "position") {
        // The index is among the parent's visible subgroups; hidden groups keep their places.
        const visibleIds = visibleSubgroups(item.parentId).map((group) => group.id);
        const merged = mergeVisibleOrder(
          groupsDoc.groups.map((group) => group.id),
          moveKey(visibleIds, item.id, target.index),
        );
        void reorderGroup(item.id, merged.indexOf(item.id));
      }
      if (item.kind === "project" && target.kind === "position") {
        // The index is among the displayed siblings; their slots in the full order take the new order.
        const keys = containerProjectKeys(item.groupId);
        void setProjectsOrder(mergeVisibleOrder(fullProjectsOrder(), moveKey(keys, item.key, target.index)));
      }
      if (item.kind === "project" && target.kind === "group") void moveProject(item.key, target.groupId);
    },
  });
  const pressProps = dragPressProps(drag);
  /** Workspaces holding the dragged workspace, which must stack above their siblings too. */
  const draggedAncestors = new Set<string>();
  if (drag.dragging?.kind === "workspace") {
    const byKey = new Map((projectRows.get(drag.dragging.projectKey) ?? NO_ROWS).map((row) => [row.key, row]));
    let cursor = byKey.get(drag.dragging.key)?.parentKey ?? null;
    while (cursor !== null && !draggedAncestors.has(cursor)) {
      draggedAncestors.add(cursor);
      cursor = byKey.get(cursor)?.parentKey ?? null;
    }
  }
  const activeKey = active.workspace?.key ?? null;
  const activeKeyRef = useRef(activeKey);
  activeKeyRef.current = activeKey;

  // Auto-expand collapsed ancestor workspaces whenever the active workspace is a hidden descendant.
  const lastAutoExpandedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeKey || lastAutoExpandedRef.current === activeKey) return;
    if (!globalForest.nodeByKey.has(activeKey)) return;
    const ancestors = getAncestorKeys(globalForest, activeKey);
    lastAutoExpandedRef.current = activeKey;
    if (ancestors.length === 0) return;
    const collapsedAncestors = ancestors.filter((ancestorKey) =>
      isChildrenCollapsed(ancestorKey, childrenCollapsedByDefault),
    );
    if (collapsedAncestors.length > 0) {
      void viewCollapse.expand({ children: collapsedAncestors });
    }
  }, [activeKey, globalForest, isChildrenCollapsed, childrenCollapsedByDefault, viewCollapse]);
  const allKeys = useMemo(
    () => new Set([...unfiltered.flatMap((group) => group.items.map((item) => item.key)), ...unfilteredPinned.map((item) => item.key)]),
    [unfiltered, unfilteredPinned],
  );
  const selection = useWorkspaceSelection(allKeys);
  /** Workspace rows in the order they show, refilled each render; pinned rows render later but show first. */
  const rowOrder = useRef<{ pinned: string[]; rest: string[] }>({ pinned: [], rest: [] });
  rowOrder.current = { pinned: [], rest: [] };
  const selectPress = selection.press;
  const onSelectPress = useCallback(
    (reference: WorkspaceRef, event: unknown) => {
      const { pinned: top, rest } = rowOrder.current;
      const shown = new Set(top);
      const order = [...top, ...rest.filter((key) => !shown.has(key))];
      return selectPress(reference.key, event, order, activeKeyRef.current);
    },
    [selectPress],
  );
  const selectedOf = (key: string) => (selection.active ? selection.keys.has(key) : undefined);
  /**
   * Where a workspace's row renders (the first label section in label grouping); null when it is not listed.
   * Used for the open workspace and for the latest one.
   */
  const pinnedSubtreeKeys = useMemo(() => {
    const set = new Set<string>();
    for (const root of globalForest.pinned) {
      set.add(root.workspace.key);
      for (const child of collectDescendantNodesPostOrder(root)) set.add(child.workspace.key);
    }
    return set;
  }, [globalForest.pinned]);
  const spotOf = useMemo(
    () =>
      (key: string | null): WorkspaceSpot | null => {
        if (!key) return null;
        if (pinnedSubtreeKeys.has(key)) return { kind: "pinned" };
        if (ungrouped && globalForest.nodeByKey.has(key)) return { kind: "project", projectKey: UNGROUPED_KEY, groupIds: [] };
        if (projectTree) {
          // In Focus mode, prefer the focused project when it renders this row (e.g. a cross-project child).
          if (focusMode && focusKey && forestByProject.get(focusKey)?.nodeByKey.has(key)) {
            return { kind: "project", projectKey: focusKey, groupIds: [] };
          }
          const project = projects.find((entry) => entry.items.some((reference) => reference.key === key));
          const projectKey = project
            ? String(project.key)
            : (globalForest.nodeByKey.get(key)?.workspace.projectKey ?? null);
          if (!projectKey) return null;
          if (focusMode) return { kind: "project", projectKey, groupIds: [] };
          // The project's group and, for a subgroup, its parent group.
          const group = groupOfProject(groupsDoc, projectKey);
          const parent = group ? parentOf(groupsDoc, group) : null;
          return { kind: "project", projectKey, groupIds: [group, parent].flatMap((entry) => (entry ? [entry.id] : [])) };
        }
        const section = flatSections.find((entry) => entry.items.some((reference) => reference.key === key));
        return section ? { kind: "section", sectionKey: section.key } : null;
      },
    [pinnedSubtreeKeys, ungrouped, projectTree, focusMode, focusKey, forestByProject, projects, globalForest, groupsDoc, flatSections],
  );
  const activeSpot = spotOf(activeKey);
  /** Collapsed parents hiding a spot's row. */
  const collapsedParents = (spot: WorkspaceSpot | null, workspaceKey: string | null): CollapsedParents | null => {
    if (!spot) return null;
    const spotForest =
      spot.kind === "project" ? (forestByProject.get(spot.projectKey) ?? globalForest) : globalForest;
    const ancestors = workspaceKey ? getAncestorKeys(spotForest, workspaceKey) : [];
    const collapsedChildAncestors = ancestors.filter((ancestorKey) =>
      isChildrenCollapsed(ancestorKey, childrenCollapsedByDefault),
    );
    if (spot.kind === "pinned") {
      return pinnedCollapsed || collapsedChildAncestors.length > 0
        ? {
            pinned: pinnedCollapsed || undefined,
            children: collapsedChildAncestors.length > 0 ? collapsedChildAncestors : undefined,
          }
        : null;
    }
    if (spot.kind === "section")
      return isCollapsed("sections", spot.sectionKey) ? { sections: [spot.sectionKey] } : null;
    const groups = spot.groupIds.filter((id) => isCollapsed("groups", id));
    const projectIds = !focusMode && !ungrouped && isCollapsed("projects", spot.projectKey) ? [spot.projectKey] : [];
    // Focus mode: the domain section holding the row's root in `spot.projectKey` (works across projects too).
    const rootKey = workspaceKey ? (ancestors.at(-1) ?? workspaceKey) : null;
    const rootNode = rootKey ? spotForest.nodeByKey.get(rootKey) : undefined;
    const rootDomainId =
      focusMode && rootNode
        ? resolveDomainId(
            readFdxMetadata(rootNode.workspace.metadata).domain,
            rootNode.workspace.branch,
            domainsOf(spot.projectKey),
          )
        : null;
    const domainSection = rootDomainId ? domainSectionKey(spot.projectKey, rootDomainId) : null;
    const sectionIds = domainSection && isCollapsed("sections", domainSection) ? [domainSection] : [];
    return groups.length > 0 || projectIds.length > 0 || sectionIds.length > 0 || collapsedChildAncestors.length > 0
      ? {
          groups: groups.length > 0 ? groups : undefined,
          projects: projectIds.length > 0 ? projectIds : undefined,
          sections: sectionIds.length > 0 ? sectionIds : undefined,
          children: collapsedChildAncestors.length > 0 ? collapsedChildAncestors : undefined,
        }
      : null;
  };
  const activeCollapsed = collapsedParents(activeSpot, activeKey);
  const expandWorkspaceAgents = useExpandWorkspaceAgents();
  const [pingKey, setPingKey] = useState<string | null>(null);
  const pingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (pingTimerRef.current) clearTimeout(pingTimerRef.current);
    };
  }, []);
  const triggerPing = useCallback((key: string) => {
    if (pingTimerRef.current) clearTimeout(pingTimerRef.current);
    setPingKey(key);
    pingTimerRef.current = setTimeout(() => {
      setPingKey(null);
      pingTimerRef.current = null;
    }, 1400);
  }, []);
  const viewportRef = useRef<View>(null);
  useBadgeBridge(viewportRef, !OFFICIAL_ROW_BADGES);
  /** Height of the sticky ProjectSwitcher header in Focus mode, so rows covered by it count as offscreen. */
  const [switcherHeight, setSwitcherHeight] = useState(0);
  const activeTopInset = focusMode && activeSpot?.kind === "project" ? switcherHeight : 0;
  const jump = useJumpToRow(drag.scrollRef, viewportRef, activeKey, activeTopInset);
  /** Stuck headings take the sidebar's own background so rows scroll out of sight under them. */
  const surface = useSurfaceBehind(viewportRef, theme);
  /** Project headings inside a group stick just below the stuck group heading. */
  const [groupHeadingHeight, setGroupHeadingHeight] = useState(0);
  /** Scroll view and content widths; the difference is the scrollbar gutter (web, when scrollbars take space). */
  const [listWidths, setListWidths] = useState({ view: 0, content: 0 });
  const scrollbarGutter = listWidths.content > 0 ? Math.max(0, listWidths.view - listWidths.content) : 0;
  const activeInOtherProject =
    focusMode && activeSpot?.kind === "project" && activeSpot.projectKey !== focusKey;
  const activeInUnfiltered =
    activeKey !== null &&
    (unfilteredPinned.some((ref) => ref.key === activeKey) ||
      unfiltered.some((group) => group.items.some((ref) => ref.key === activeKey)));
  const showActiveJump =
    activeKey !== null && drag.dragging === null && (activeSpot !== null || activeInUnfiltered);
  const pendingRevealRef = useRef<string | null>(null);
  useEffect(() => {
    if (!pendingRevealRef.current || pendingRevealRef.current !== activeKey || !activeSpot) return;
    pendingRevealRef.current = null;
    if (activeInOtherProject && activeSpot.kind === "project") focus.setFocus(activeSpot.projectKey);
    if (activeCollapsed) void viewCollapse.expand(activeCollapsed);
  }, [activeKey, activeSpot, activeInOtherProject, activeCollapsed, focus, viewCollapse]);
  const jumpToActive = () => {
    if (!activeKey) return;
    triggerPing(activeKey);
    expandWorkspaceAgents(activeKey);
    if (activeSpot === null && activeInUnfiltered) {
      pendingRevealRef.current = activeKey;
      jump.jump(true);
      if (query) setQuery("");
      if (filtersActive) void clearFilters();
      if (focusMode && activeProjectKey && activeProjectKey !== focusKey) {
        focus.setFocus(activeProjectKey);
      }
      return;
    }
    if (activeInOtherProject || activeCollapsed) {
      jump.jump(true);
      if (activeInOtherProject && activeSpot?.kind === "project") focus.setFocus(activeSpot.projectKey);
      if (activeCollapsed) void viewCollapse.expand(activeCollapsed);
    } else jump.jump(false);
  };
  /** Every heading on display that can collapse, for Collapse all and Expand all. */
  const collapseTargets = {
    groups: visibleGroups.flatMap((group) => [group.id, ...visibleSubgroups(group.id).map((subgroup) => subgroup.id)]),
    projects: grouping === "project" ? projects.map((project) => String(project.key)) : [],
    sections: focusMode
      ? focusLayout.sections.flatMap((section) => (section.domain ? [section.key] : []))
      : flatSections.map((section) => section.key),
    children: ungrouped ? [...globalForest.nodeByKey.values()].filter(n => n.children.length).map(n => n.workspace.key) : [],
    pinned: globalForest.pinned.length > 0,
  };
  const anyExpanded =
    collapseTargets.children.some(key => !isChildrenCollapsed(key, childrenCollapsedByDefault)) ||
    collapseTargets.groups.some((id) => !isCollapsed("groups", id)) ||
    collapseTargets.projects.some((key) => !isCollapsed("projects", key)) ||
    collapseTargets.sections.some((key) => !isCollapsed("sections", key)) ||
    (collapseTargets.pinned && !pinnedCollapsed);
  const hasCollapsible =
    collapseTargets.children.length > 0 ||
    collapseTargets.groups.length + collapseTargets.projects.length + collapseTargets.sections.length > 0 ||
    collapseTargets.pinned;
  const [searchFocus, setSearchFocus] = useState(0);
  useActionHandler("locate", jumpToActive);
  useActionHandler("search", () => {
    setSearchJustOpened(true);
    setSearchFocus(current => current + 1);
    if (!settings.showSearch) void setOption("showSearch", true);
  });
  useActionHandler("collapse", () => {
    void viewCollapse.setMany({
      ...collapseTargets,
      children: [...globalForest.nodeByKey.values()].filter(n => n.children.length).map(n => n.workspace.key),
    }, true);
  });
  const toolbarActions: ToolbarAction[] = [
    ...(showActiveJump
      ? [{ id: "active", icon: "LocateFixed", label: t("jump.a11y"), onPress: jumpToActive }]
      : []),
    ...(hasCollapsible
      ? [
          {
            id: "collapse",
            icon: anyExpanded ? "ChevronsDownUp" : "ChevronsUpDown",
            label: t(anyExpanded ? "toolbar.collapseAll" : "toolbar.expandAll"),
            onPress: () => void viewCollapse.setMany(collapseTargets, anyExpanded),
          },
        ]
      : []),
    ...(grouping === "project" ? [{ id: "newGroup", icon: "ListPlus", label: t("common.newGroup"), onPress: () => newGroup() }] : []),
    {
      id: "search",
      icon: "Search",
      label: t(settings.showSearch ? "toolbar.hideSearch" : "toolbar.search"),
      active: settings.showSearch,
      onPress: () => {
        setSearchJustOpened(!settings.showSearch);
        void setOption("showSearch", !settings.showSearch);
      },
    },
    {
      id: "options",
      icon: (color: string) => <SlidersIcon color={color} size={14} />,
      label: t("options.preferences"),
      onPress: () => setOptionsOpen(true),
    },
  ];
  /** Wraps the active workspace row so its position can be measured for a jump and highlighted on locate. */
  const trackRow = (node: ReactNode, key: string, isActive: boolean, pinnedRow = false) => {
    (pinnedRow ? rowOrder.current.pinned : rowOrder.current.rest).push(key);
    if (!isActive) return node;
    const pinged = pingKey === key;
    return (
      <View
        key={key}
        ref={jump.rowRef}
        collapsable={false}
        onLayout={jump.remeasure}
        style={pinged ? { backgroundColor: withAlpha(theme.colors.accent, 0.16), borderRadius: 6 } : undefined}
      >
        {node}
        {pinged ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: 0,
              right: 2,
              bottom: 0,
              left: 2,
              borderRadius: 6,
              borderWidth: 1.5,
              borderColor: withAlpha(theme.colors.accent, 0.7),
            }}
          />
        ) : null}
      </View>
    );
  };
  /** Reads a shared project's appearance, falling back to settings saved under a host-qualified key. */
  const appearanceOf = useCallback(
    (key: string): Appearance => {
      const own = projectAppearance(key);
      if (!isEmptyAppearance(own)) return own;
      for (const alias of aliasesByIdentity.get(key) ?? []) {
        const candidate = projectAppearance(alias);
        if (!isEmptyAppearance(candidate)) return candidate;
      }
      return own;
    },
    [projectAppearance, aliasesByIdentity],
  );
  const metrics = useMemo(() => densityMetrics(settings, theme.fontSize?.base), [settings, theme.fontSize?.base]);
  const paseoHosts = usePaseoHostAppearance();
  const hostLabel = (hostId: string) => hostLabels.get(hostId) ?? hostId;
  const hostBadge = (reference: WorkspaceRef, crossHost = false) => {
    if (!multiHost) return {};
    const paseo = paseoHosts?.get(reference.hostId);
    if (paseo) {
      if (!crossHost && paseo.display === "hidden") return {};
      return {
        hostTag: hostLabel(reference.hostId),
        hostColor: paseoHostColor(paseo, theme),
        hostFill: false,
        hostIcon: paseo.icon,
        hostShowLabel: !crossHost && paseo.display === "name",
      };
    }
    const color = settings.hostColors[reference.hostId] ?? DEFAULT_HOST_COLOR;
    return {
      hostTag: hostLabel(reference.hostId),
      hostColor: hostColorValue(color, theme),
      hostFill: color !== "none",
      hostShowLabel: !crossHost,
    };
  };
  /** A workspace block: its row (the drag handle) and, inside the same block, its Orca subtree. */
  const renderTreeNode = (
    node: SidebarForestNode,
    key: string,
    groupId: string | null,
    domainSection: string | null = null,
  ): ReactNode => {
    const rowRef = node.workspace.reference;
    const rowItem: DragItem = { kind: "workspace", key: rowRef.key, projectKey: key, groupId };
    const hasChildren = node.children.length > 0;
    const childrenCollapsed = hasChildren && isChildrenCollapsed(rowRef.key, childrenCollapsedByDefault);
    return (
      <DragBlock
        key={rowRef.key}
        drag={drag}
        lifted={drag.isDragging(rowItem)}
        raised={draggedAncestors.has(rowRef.key)}
        onLayout={drag.onWorkspaceLayout(rowRef.key, node.parentKey, node.parentKey === null ? domainSection : null)}
        theme={theme}
      >
        <DragHandle drag={drag} item={rowItem}>
          {trackRow(
            <TreeWorkspaceRow
              reference={rowRef}
              active={active.workspace?.key === rowRef.key}
              navigation={navigation}
              theme={theme}
              settings={settings}
              {...hostBadge(rowRef, node.crossHost)}
              depth={node.depth}
              forestNode={node}
              childrenCollapsed={childrenCollapsed}
              onToggleChildren={
                hasChildren
                  ? () => void toggleChildren(rowRef.key, childrenCollapsedByDefault)
                  : undefined
              }
              onOpenParentWorkspace={(parentRef) => navigation.openWorkspace(parentRef)}
              simple={node.depth > 0 && !settings.fullNestedRows}
              projectInHeading={!ungrouped}
              pressProps={pressProps}
              onMenu={openWorkspaceMenu}
              onRequestSafeArchive={openWorkspaceSafeArchive}
              selected={selectedOf(rowRef.key)}
              onSelectPress={onSelectPress}
            />,
            rowRef.key,
            activeSpot?.kind === "project" && (ungrouped || activeSpot.projectKey === key) && rowRef.key === activeKey,
          )}
        </DragHandle>
        {hasChildren && !childrenCollapsed ? node.children.map((child) => renderTreeNode(child, key, groupId)) : null}
      </DragBlock>
    );
  };
  const renderProject = (project: (typeof projects)[number], index: number, groupId: string | null) => {
    const key = String(project.key);
    const title = titleByIdentity.get(key) ?? project.title ?? key;
    const collapsed = isCollapsed("projects", key);
    const item: DragItem = { kind: "project", key, groupId };
    const projectRef = projectRefs.get(key) ?? null;
    const header = (
      <ProjectHeader
        title={title}
        appearance={appearanceOf(key)}
        hostTag={null}
        hostColor={hostColorValue("accent", theme)}
        hostFill={false}
        collapsed={collapsed}
        count={settings.showProjectCounts ? project.items.length : null}
        status={collapsed ? mostUrgent(project.items, indicators) : null}
        tight={groupId !== null && index === 0}
        onToggle={() => void toggle("projects", key)}
        onNewWorkspace={projectRef ? () => navigation.openProject(projectRef) : null}
        onMenu={(event) => openMenuAt(event, () => setProjectMenu({ key, title, ref: projectRef }))}
        pressProps={pressProps}
        icon={
          projectRef ? (
            <ProjectIcon reference={projectRef} identity={key} title={title} size={metrics.primaryFontSize + 2} />
          ) : null
        }
        theme={theme}
        fontSize={metrics.primaryFontSize}
        lineHeight={metrics.primaryLineHeight}
      />
    );
    const body = collapsed ? null : project.items.length === 0 ? (
      projectRef ? (
        <NewWorkspaceRow onPress={() => navigation.openProject(projectRef)} theme={theme} metrics={metrics} />
      ) : null
    ) : (
      <>
        {(cappedProjects.get(key)?.visible ?? []).map((rootNode) => renderTreeNode(rootNode, key, groupId))}
        {(cappedProjects.get(key)?.hidden ?? 0) > 0 ? (
          <ShowMoreRow
            count={cappedProjects.get(key)?.hidden ?? 0}
            onPress={() => reveal.revealSection(key)}
            theme={theme}
            metrics={metrics}
          />
        ) : null}
      </>
    );
    // Stuck headings sit away from their measured layout slot, so drop targets under them are off.
    const sticky = drag.dragging ? undefined : stickyStyle(groupId ? groupHeadingHeight : 0, surface, STICKY_PROJECT_Z);
    return (
      <DragBlock
        key={project.key}
        drag={drag}
        lifted={drag.isDragging(item)}
        raised={drag.containsDraggedWorkspace(key)}
        onLayout={drag.onProjectLayout(key)}
        theme={theme}
      >
        <DragHandle drag={drag} item={item} style={drag.isDragging(item) ? undefined : sticky}>
          {header}
        </DragHandle>
        {/* Space after an open project's rows, so its end reads before the next heading; closed ones sit tight. */}
        {body ? <View style={{ paddingBottom: 8 }}>{body}</View> : null}
      </DragBlock>
    );
  };
  /** Project mode: the focused project's rows, Unassigned first, then a section per non-empty domain. */
  const renderFocus = () => {
    if (!focusKey) return null;
    const projectRef = projectRefs.get(focusKey) ?? null;
    const project = projects.find((entry) => String(entry.key) === focusKey);
    const empty = focusLayout.sections.length === 0;
    const draggingFocusWorkspace = drag.dragging?.kind === "workspace" && drag.dragging.projectKey === focusKey;
    const draggedDomainId = draggingFocusWorkspace && drag.dragging?.kind === "workspace"
      ? domainOfWorkspaceKey(drag.dragging.key)
      : undefined;
    const sections = focusLayout.sections.map((section) => {
      const sectionDomainId = section.domain?.id ?? null;
      const collapsed = section.domain !== null && isCollapsed("sections", section.key);
      const containsDragged = draggingFocusWorkspace && draggedDomainId === sectionDomainId;
      const isDropTarget =
        draggingFocusWorkspace && drag.target?.kind === "domain" && drag.target.domainId === sectionDomainId;
      return (
        <View
          key={section.key}
          onLayout={drag.onDomainSectionLayout(section.key)}
          style={containsDragged ? { zIndex: 10 } : undefined}
        >
          {section.domain ? (
            <DomainHeader
              domain={section.domain}
              collapsed={collapsed}
              status={collapsed && section.urgent !== "idle" ? section.urgent : null}
              dropHighlighted={isDropTarget}
              onLayout={drag.onDomainHeaderLayout(section.key)}
              onToggle={() => void toggle("sections", section.key)}
              onMenu={(event) => {
                const domainId = section.domain?.id;
                if (domainId) openMenuAt(event, () => setDomainUi({ kind: "menu", domainId }));
              }}
              theme={theme}
              fontSize={metrics.primaryFontSize}
              lineHeight={metrics.primaryLineHeight}
            />
          ) : null}
          {collapsed ? null : section.visible.map((root) => renderTreeNode(root, focusKey, null, section.key))}
          {!collapsed && section.hidden > 0 ? (
            <ShowMoreRow
              count={section.hidden}
              label={t("domains.stale", { count: section.hidden })}
              onPress={() => reveal.revealSection(section.key)}
              theme={theme}
              metrics={metrics}
            />
          ) : null}
        </View>
      );
    });
    return (
      <DragBlock
        key={`focus:${focusKey}`}
        drag={drag}
        lifted={false}
        raised={drag.containsDraggedWorkspace(focusKey)}
        onLayout={drag.onProjectLayout(focusKey)}
        theme={theme}
      >
        <View onLayout={drag.onFocusBodyLayout} style={{ paddingTop: 4, paddingBottom: 8 }}>
          {empty && projectRef && (project?.items.length ?? 0) === 0 ? (
            <NewWorkspaceRow onPress={() => navigation.openProject(projectRef)} theme={theme} metrics={metrics} />
          ) : null}
          {sections}
          {draggingFocusWorkspace && focusDropTray.length > 0
            ? focusDropTray.map((entry, index) => {
                const highlighted = drag.target?.kind === "domain" && drag.target.domainId === entry.domainId;
                return (
                  <View
                    key={entry.key}
                    onLayout={drag.onDomainSectionLayout(entry.key)}
                    style={{
                      minHeight: 32,
                      marginTop: index === 0 ? 10 : 6,
                      marginHorizontal: 8,
                      paddingHorizontal: 10,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderStyle: "dashed",
                      borderColor: highlighted ? theme.colors.accent : theme.colors.border,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: HEADING_GAP,
                    }}
                  >
                    {entry.icon ? (
                      <Text style={{ fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight }}>
                        {entry.icon}
                      </Text>
                    ) : (
                      <Icon
                        name={entry.domainId === null ? "Inbox" : "Layers"}
                        size={metrics.secondaryFontSize}
                        color={highlighted ? theme.colors.accent : theme.colors.foregroundMuted}
                      />
                    )}
                    <Text
                      numberOfLines={1}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        color: highlighted ? theme.colors.accent : theme.colors.foregroundMuted,
                        fontSize: metrics.secondaryFontSize,
                        lineHeight: metrics.secondaryLineHeight,
                        fontWeight: highlighted ? "600" : "500",
                      }}
                    >
                      {entry.label}
                    </Text>
                  </View>
                );
              })
            : null}
        </View>
      </DragBlock>
    );
  };
  /** Dashed placeholder for a group or subgroup with nothing to show. */
  const emptyGroup = (
    <View
      style={{
        minHeight: metrics.rowMinHeight,
        marginLeft: metrics.rowIndent,
        marginRight: 12,
        marginVertical: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderStyle: "dashed",
        borderColor: theme.colors.border,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          color: theme.colors.foregroundMuted,
          fontSize: metrics.secondaryFontSize,
          lineHeight: metrics.secondaryLineHeight,
        }}
      >
        {t("empty.group")}
      </Text>
    </View>
  );
  /**
   * Nested content shift. At large indentation a child's chevron lines up with its group's icon (after the
   * group's chevron and gap); smaller indentation options shrink the step in proportion.
   */
  const nestIndent = Math.round((metrics.primaryFontSize + HEADING_GAP) * metrics.indentScale);
  /** A subgroup inside its group body: heading (draggable among its siblings, not sticky yet), then its projects. */
  const renderSubgroup = (subgroup: Group, parentId: string, index: number) => {
    const members = membersOf(subgroup.id);
    const collapsed = isCollapsed("groups", subgroup.id);
    const item: DragItem = { kind: "subgroup", id: subgroup.id, parentId };
    return (
      <DragBlock
        key={`subgroup:${subgroup.id}`}
        drag={drag}
        lifted={drag.isDragging(item)}
        raised={drag.containsDragged(subgroup.id)}
        onLayout={drag.onSubgroupLayout(subgroup.id)}
        theme={theme}
      >
        <DragHandle drag={drag} item={item}>
          <GroupHeader
            group={subgroup}
            collapsed={collapsed}
            count={members.length}
            status={collapsed ? mostUrgent(members.flatMap((project) => project.items), indicators) : null}
            tight={index === 0}
            onToggle={() => void toggle("groups", subgroup.id)}
            onMenu={(event) => openMenuAt(event, () => setGroupMenuId(subgroup.id))}
            pressProps={pressProps}
            theme={theme}
            fontSize={metrics.primaryFontSize}
            lineHeight={metrics.primaryLineHeight}
          />
        </DragHandle>
        {collapsed ? null : members.length > 0 ? (
          <View onLayout={drag.onSubgroupBodyLayout(subgroup.id)} style={{ paddingLeft: nestIndent }}>
            {members.map((project, memberIndex) => renderProject(project, memberIndex, subgroup.id))}
          </View>
        ) : (
          emptyGroup
        )}
      </DragBlock>
    );
  };
  const sections: ReactNode[] = visibleGroups.map((group) => {
    const members = membersOf(group.id);
    const subgroups = visibleSubgroups(group.id);
    /** Counts and the status dot roll up through subgroups. */
    const allMembers = allMembersOf(group.id);
    const collapsed = isCollapsed("groups", group.id);
    const item: DragItem = { kind: "group", id: group.id };
    return (
      <DragBlock
        key={`group:${group.id}`}
        drag={drag}
        lifted={drag.isDragging(item)}
        raised={drag.containsDragged(group.id)}
        onLayout={drag.onGroupLayout(group.id)}
        theme={theme}
      >
        <DragHandle
          drag={drag}
          item={item}
          style={drag.dragging ? undefined : stickyStyle(0, surface, STICKY_SECTION_Z)}
          onLayout={(event) => setGroupHeadingHeight(event.nativeEvent.layout.height)}
        >
          <GroupHeader
            group={group}
            collapsed={collapsed}
            count={allMembers.length}
            status={collapsed ? mostUrgent(allMembers.flatMap((project) => project.items), indicators) : null}
            onToggle={() => void toggle("groups", group.id)}
            onMenu={(event) => openMenuAt(event, () => setGroupMenuId(group.id))}
            pressProps={pressProps}
            theme={theme}
            fontSize={metrics.primaryFontSize}
            lineHeight={metrics.primaryLineHeight}
          />
        </DragHandle>
        {collapsed ? null : members.length > 0 || subgroups.length > 0 ? (
          // Shift nested subgroups and projects so their chevron lines up with the group icon.
          <View onLayout={drag.onGroupBodyLayout(group.id)} style={{ paddingLeft: nestIndent }}>
            {subgroups.map((subgroup, index) => renderSubgroup(subgroup, group.id, index))}
            {members.map((project, index) => renderProject(project, subgroups.length + index, group.id))}
          </View>
        ) : (
          emptyGroup
        )}
      </DragBlock>
    );
  });
  const menuGroup = groupsDoc.groups.find((group) => group.id === groupMenuId) ?? null;
  const menuGroupParent = menuGroup ? parentOf(groupsDoc, menuGroup) : null;
  const menuGroupProjects = menuGroup
    ? (menuGroupParent ? membersOf(menuGroup.id) : allMembersOf(menuGroup.id)).map((project) => String(project.key))
    : [];
  return (
    <View style={{ flex: 1 }}>
      {settings.showSearch ? (
        <View
          style={{
            zIndex: 1,
            flexDirection: "row",
            paddingLeft: 8,
            paddingRight: 4 + scrollbarGutter,
            paddingVertical: 6,
            borderBottomWidth: 1,
            borderBottomColor: theme.colors.border,
          }}
        >
          <SearchBox key={searchFocus} value={query} onChange={setQuery} theme={theme} autoFocus={searchJustOpened} />
        </View>
      ) : null}
      {folders[0] ? (
        <View style={{ padding: 8, gap: 3, maxHeight: 136 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Icon name="TriangleAlert" color={theme.colors.statusWarning} size={13} />
            <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: metrics.secondaryFontSize }}>
              {t("row.retained")} · {hostLabel(folders[0].hostId)}{folders.length > 1 ? " (" + folders.length + ")" : ""}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel={t("common.close")} hitSlop={6}
              onPress={() => retainedFolders.dismiss(folders[0]!)}>
              <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
            </Pressable>
          </View>
          <ScrollView>
            <Pressable accessibilityRole="button" accessibilityLabel={t("common.copyPath")}
              onPress={() => void copyText(folders[0]!.path).then(
                () => toast.show(t("common.copiedPath"), { variant: "success" }),
                error => toast.show(String(error), { variant: "error" }),
              )}>
              <Text style={{ color: theme.colors.accent, fontSize: metrics.secondaryFontSize }}>{folders[0].path}</Text>
            </Pressable>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: metrics.secondaryFontSize }}>{folders[0].reason}</Text>
          </ScrollView>
        </View>
      ) : null}
      <ViewOptionsModal
        theme={theme}
        settings={settings}
        filters={filters}
        filterOptions={{ projects: projectOptions, labels: labelOptions }}
        open={optionsOpen}
        onOpenChange={setOptionsOpen}
        collapseByDefault={collapse.collapsedByDefault}
        onCollapseByDefaultChange={(value) => {
          reveal.resetAll();
          void collapse.setDefaultCollapsed(value);
        }}
      />
      <View ref={viewportRef} collapsable={false} style={{ flex: 1 }}>
        <ScrollView
          ref={drag.scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: TOOLBAR_CLEARANCE }}
          showsVerticalScrollIndicator={false}
          scrollEnabled={!drag.locked}
          scrollEventThrottle={16}
          onScroll={(event) => {
            drag.onScroll(event);
            const offset = event.nativeEvent.contentOffset.y;
            jump.onScroll(offset);
          }}
          onLayout={(event) => {
            drag.onViewportLayout(event);
            jump.remeasure();
            const view = event.nativeEvent.layout.width;
            setListWidths((current) => (current.view === view ? current : { ...current, view }));
          }}
          onContentSizeChange={(width, height) => {
            drag.onContentSizeChange(width, height);
            jump.remeasure();
          }}
        >
          <View onLayout={drag.onContentRootLayout} collapsable={false}>
            {/* Measures the content width, which excludes the scrollbar gutter. */}
            <View
              onLayout={(event) => {
                const content = event.nativeEvent.layout.width;
                setListWidths((current) => (current.content === content ? current : { ...current, content }));
              }}
            />
          {settings.showNeedsYou && !search ? (
            <NeedsYouSection
              activeAgentKey={active.agent?.key ?? null}
              collapsed={isCollapsed("sections", NEEDS_YOU_SECTION)}
              onToggle={() => void toggle("sections", NEEDS_YOU_SECTION)}
              navigation={navigation}
              theme={theme}
              metrics={metrics}
            />
          ) : null}
          {globalForest.pinned.length > 0 ? (
            <View
              onLayout={drag.onPinnedSectionLayout}
              style={drag.dragging?.kind === "pinned" ? { paddingBottom: 6, zIndex: 10 } : { paddingBottom: 6 }}
            >
              <View style={drag.dragging ? undefined : stickyStyle(0, surface, STICKY_SECTION_Z)}>
                <PinnedHeader
                  appearance={pinnedAppearance}
                  collapsed={pinnedCollapsed}
                  count={globalForest.pinned.length}
                  quiet={focusMode}
                  onToggle={() => void togglePinned()}
                  onMenu={() => setEditingAppearance({ kind: "pinned" })}
                  theme={theme}
                  fontSize={metrics.primaryFontSize}
                  lineHeight={metrics.primaryLineHeight}
                />
              </View>
              {pinnedCollapsed ? null : (
                <>
                  <View onLayout={drag.onPinnedListLayout}>
                    {globalForest.pinned.map((rootNode) => {
                      const renderPinnedNode = (node: SidebarForestNode): ReactNode => {
                        const reference = node.workspace.reference;
                        const hasChildren = node.children.length > 0;
                        const childrenCollapsed =
                          hasChildren && isChildrenCollapsed(reference.key, childrenCollapsedByDefault);
                        const row = trackRow(
                          <TreeWorkspaceRow
                            reference={reference}
                            active={active.workspace?.key === reference.key}
                            navigation={navigation}
                            theme={theme}
                            settings={settings}
                            pinned={node.depth === 0}
                            depth={node.depth}
                            forestNode={node}
                            childrenCollapsed={childrenCollapsed}
                            onToggleChildren={
                              hasChildren
                                ? () => void toggleChildren(reference.key, childrenCollapsedByDefault)
                                : undefined
                            }
                            onOpenParentWorkspace={(parentRef) => navigation.openWorkspace(parentRef)}
                            simple={node.depth > 0 && !settings.fullNestedRows}
                            {...hostBadge(reference)}
                            pressProps={node.depth === 0 ? pressProps : undefined}
                            onMenu={openWorkspaceMenu}
                            onRequestSafeArchive={openWorkspaceSafeArchive}
                            selected={selectedOf(reference.key)}
                            onSelectPress={onSelectPress}
                          />,
                          reference.key,
                          activeSpot?.kind === "pinned" && reference.key === activeKey,
                          true,
                        );
                        if (node.depth === 0) {
                          const item: DragItem = { kind: "pinned", key: reference.key };
                          return (
                            <DragBlock
                              key={reference.key}
                              drag={drag}
                              lifted={drag.isDragging(item)}
                              onLayout={drag.onPinnedLayout(reference.key)}
                              theme={theme}
                            >
                              <DragHandle drag={drag} item={item}>
                                {row}
                              </DragHandle>
                              {hasChildren && !childrenCollapsed
                                ? node.children.map((child) => renderPinnedNode(child))
                                : null}
                            </DragBlock>
                          );
                        }
                        return (
                          <View key={reference.key}>
                            {row}
                            {hasChildren && !childrenCollapsed
                              ? node.children.map((child) => renderPinnedNode(child))
                              : null}
                          </View>
                        );
                      };
                      return renderPinnedNode(rootNode);
                    })}
                  </View>
                </>
              )}
            </View>
          ) : null}
          {focusMode ? (
            <View
              onLayout={(event) => {
                const height = event.nativeEvent.layout.height;
                setSwitcherHeight((current) => (current === height ? current : height));
              }}
              style={[
                drag.dragging ? undefined : stickyStyle(0, surface, STICKY_SECTION_Z),
                {
                  backgroundColor: surface,
                  borderTopWidth: globalForest.pinned.length > 0 ? 1 : 0,
                  borderBottomWidth: 1,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <ProjectSwitcher
                projects={switcherProjects}
                focusKey={focusKey}
                previousKey={focus.previous}
                shortcuts={focus.shortcuts}
                onFocus={focus.setFocus}
                onToggleShortcut={focus.toggleShortcut}
                onNewWorkspace={
                  focusKey && projectRefs.get(focusKey)
                    ? () => {
                        const reference = focusKey ? projectRefs.get(focusKey) : undefined;
                        if (reference) navigation.openProject(reference);
                      }
                    : null
                }
                onMenu={(event, shortcut) => {
                  const key = shortcut?.key ?? focusKey;
                  if (!key) {
                    setOptionsOpen(true);
                    return;
                  }
                  const project = shortcut ?? switcherProjects.find((candidate) => candidate.key === key);
                  openMenuAt(event, () => setProjectMenu({ key, title: project?.title ?? key, ref: projectRefs.get(key) ?? null }));
                }}
                theme={theme}
                fontSize={metrics.primaryFontSize}
              />
            </View>
          ) : null}
          {!connecting && !pending && !unfiltered.length && !focusMode ? (
            <Text style={{ color: theme.colors.foregroundMuted, padding: 12, fontSize: metrics.secondaryFontSize }}>
              {t(hosts.some(host => host.status === "online") ? "empty.workspaces" : "empty.offline")}
            </Text>
          ) : pending || (connecting && !unfiltered.length) ? (
            <View style={{ paddingHorizontal: 12, paddingVertical: 6 }}>
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: 12 }}>
                {t(pending ? "empty.filteredHosts" : "empty.connecting")}
              </Text>
              {pending ? <Pressable accessibilityRole="button" onPress={() => void clearFilters()}>
                <Text style={{ color: theme.colors.foreground, paddingVertical: 6 }}>{t("empty.clear")}</Text>
              </Pressable> : null}
            </View>
          ) : filtered && unfiltered.length > 0 && grouped.length === 0 ? (
            <FilterEmptyState
              onClear={() => {
                setQuery("");
                if (filtersActive) void clearFilters();
              }}
              theme={theme}
            />
          ) : null}
          {sections}
          {ungrouped ? (
            <View onLayout={drag.onProjectLayout(UNGROUPED_KEY)}>
              {ungroupedRoots.map(node => renderTreeNode(node, UNGROUPED_KEY, null))}
            </View>
          ) : null}
          {flatSections.map((section) => {
            const collapsed = isCollapsed("sections", section.key);
            return (
              <View key={section.key}>
                <View style={drag.dragging ? undefined : stickyStyle(0, surface, STICKY_SECTION_Z)}>
                  <SectionHeader
                    title={section.title}
                    indicator={section.indicator}
                    collapsed={collapsed}
                    count={section.items.length}
                    onToggle={() => void toggle("sections", section.key)}
                    theme={theme}
                    fontSize={metrics.primaryFontSize}
                    lineHeight={metrics.primaryLineHeight}
                  />
                </View>
                {collapsed ? null : (
                  <>
                    {(cappedSections.get(section.key)?.visible ?? section.items).map((reference) =>
                      trackRow(
                        <TreeWorkspaceRow
                          key={reference.key}
                          reference={reference}
                          active={active.workspace?.key === reference.key}
                          navigation={navigation}
                          theme={theme}
                          settings={settings}
                          forestNode={globalForest.nodeByKey.get(reference.key)}
                          {...hostBadge(reference)}
                          onMenu={openWorkspaceMenu}
                          onRequestSafeArchive={openWorkspaceSafeArchive}
                          selected={selectedOf(reference.key)}
                          onSelectPress={onSelectPress}
                        />,
                        reference.key,
                        activeSpot?.kind === "section" &&
                          activeSpot.sectionKey === section.key &&
                          reference.key === activeKey,
                      ),
                    )}
                    {(cappedSections.get(section.key)?.hidden ?? 0) > 0 ? (
                      <ShowMoreRow
                        count={cappedSections.get(section.key)?.hidden ?? 0}
                        onPress={() => reveal.revealSection(section.key)}
                        theme={theme}
                        metrics={metrics}
                      />
                    ) : null}
                  </>
                )}
              </View>
            );
          })}
          <View onLayout={drag.onUngroupedLayout} style={drag.containsDragged(null) ? { zIndex: 10 } : undefined}>
            {focusMode ? renderFocus() : ungroupedProjects.map((project, index) => renderProject(project, index, null))}
            {drag.dragging?.kind === "project" && drag.dragging.groupId !== null && ungroupedProjects.length === 0 ? (
              // Drop zone for ungrouping when no project is ungrouped yet.
              <View
                style={{
                  minHeight: metrics.rowMinHeight,
                  marginLeft: metrics.rowIndent,
                  marginRight: 12,
                  marginTop: 16,
                  marginBottom: 4,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderStyle: "dashed",
                  borderColor: theme.colors.border,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: metrics.secondaryFontSize, lineHeight: metrics.secondaryLineHeight }}>
                  {t("common.ungrouped")}
                </Text>
              </View>
            ) : null}
          </View>
          <DropIndicator
            drag={drag}
            theme={theme}
            nestLabel={t("domains.dropNest")}
            detachLabel={t("domains.dropDetach")}
            workspaceInset={(item, depth) => {
              const group = groupsDoc.groups.find((entry) => entry.id === item.groupId);
              const levels = !group ? 0 : parentOf(groupsDoc, group) ? 2 : 1;
              return levels * nestIndent + metrics.rowIndent + depth * TREE_STEP;
            }}
          />
          </View>
        </ScrollView>
        {selection.active ? (
          <SelectionBar keys={selection.keys} onExit={selection.exit} theme={theme} rightInset={scrollbarGutter} />
        ) : drag.dragging === null ? (
          <ViewToolbar actions={toolbarActions} theme={theme} rightInset={scrollbarGutter} />
        ) : null}
      </View>
      <GroupEditorModal
        open={editing !== undefined}
        group={editing ?? null}
        parentId={newGroupParentId}
        onClose={() => setEditing(undefined)}
        theme={theme}
      />
      <GroupMenu
        group={menuGroup}
        anchor={menuAnchor}
        parent={menuGroupParent}
        subgroupCount={menuGroup && !menuGroupParent ? subgroupsOf(groupsDoc, menuGroup.id).length : 0}
        projectKeys={menuGroupProjects}
        collapse={viewCollapse}
        onEdit={(group) => {
          setGroupMenuId(null);
          setEditing(group);
        }}
        onNewSubgroup={(group) => {
          setGroupMenuId(null);
          newGroup(group.id);
        }}
        onMove={(group) => {
          setGroupMenuId(null);
          setMovingGroup(group);
        }}
        onClose={() => setGroupMenuId(null)}
        theme={theme}
      />
      <ProjectMenu
        project={projectMenu}
        anchor={menuAnchor}
        onNewWorkspace={(reference) => navigation.openProject(reference)}
        onOpenSettings={openProjectSettings}
        onDisplayPreferences={focusMode ? () => setOptionsOpen(true) : undefined}
        onEdit={(target) => {
          setProjectMenu(null);
          setEditingAppearance({ kind: "project", project: target });
        }}
        onMove={(target) => {
          setProjectMenu(null);
          setMoving(target);
        }}
        onArchiveMany={(target) => {
          setProjectMenu(null);
          setArchivingMany(target);
        }}
        onUnpin={projectMenu && focus.shortcuts.includes(projectMenu.key) ? focus.toggleShortcut : undefined}
        onNewDomain={
          focusMode && projectMenu?.key === focusKey
            ? () => {
                setProjectMenu(null);
                setDomainUi({ kind: "edit", domainId: null });
              }
            : undefined
        }
        onClose={() => setProjectMenu(null)}
        theme={theme}
      />
      <MoveProjectModal
        project={moving}
        currentGroupId={moving ? (groupOfProject(groupsDoc, moving.key)?.id ?? null) : null}
        onBack={(target) => {
          setMoving(null);
          setProjectMenu({ ...target, ref: projectRefs.get(target.key) ?? null });
        }}
        onClose={() => setMoving(null)}
        onNewGroup={() => {
          setMoving(null);
          newGroup();
        }}
        theme={theme}
      />
      <BulkArchiveModal
        project={archivingMany}
        activeKey={activeKey}
        includeBackground={settings.showBackground}
        onBack={(target) => {
          setArchivingMany(null);
          setProjectMenu({ ...target, ref: projectRefs.get(target.key) ?? null });
        }}
        onClose={() => setArchivingMany(null)}
        theme={theme}
      />
      <MoveGroupModal
        group={movingGroup}
        onBack={(group) => {
          setMovingGroup(null);
          setGroupMenuId(group.id);
        }}
        onClose={() => setMovingGroup(null)}
        theme={theme}
      />
      <AppearanceEditorModal
        open={editingAppearance !== null}
        title={
          editingAppearance?.kind === "project"
            ? t("projectMenu.editTitle", { name: editingAppearance.project.title })
            : t("pinned.edit")
        }
        value={
          editingAppearance?.kind === "project" ? appearanceOf(editingAppearance.project.key) : pinnedAppearance
        }
        ready={appearanceState.status === "ready"}
        saveError={appearanceState.saveError}
        note={
          editingAppearance?.kind !== "project"
            ? undefined
            : openProjectSettings
              ? t("editor.projectSettingsNote")
              : t("editor.projectSettingsNoteNative")
        }
        noteAction={
          editingAppearance?.kind === "project" && openProjectSettings && projectRefs.has(editingAppearance.project.key)
            ? {
                label: t("editor.openProjectSettings"),
                onPress: () => {
                  const reference = projectRefs.get(editingAppearance.project.key);
                  setEditingAppearance(null);
                  if (reference) openProjectSettings(reference);
                },
              }
            : undefined
        }
        onSave={(next) =>
          editingAppearance?.kind === "project"
            ? setProjectAppearance(editingAppearance.project.key, next)
            : setPinnedAppearance(next)
        }
        onClose={() => setEditingAppearance(null)}
        theme={theme}
      />
      <DomainDropdown
        ui={domainUi}
        domains={shownDomains}
        anchor={menuAnchor}
        onClose={() => setDomainUi(null)}
        onOpen={setDomainUi}
        onSaveDomain={(domainId, edit, assign) => {
          if (!focusKey) return;
          const fields = {
            label: edit.label,
            icon: edit.icon || undefined,
            branchPrefixes: edit.branchPrefixes.length > 0 ? [...edit.branchPrefixes] : undefined,
          };
          if (domainId) {
            void updateDomain(focusKey, shownDomains, domainId, fields);
          } else {
            const id = addDomain(focusKey, shownDomains, fields);
            if (id && assign) assignDomain(assign.workspaceKey, id);
          }
          setDomainUi(null);
        }}
        onMoveDomain={(domainId, offset) => {
          if (focusKey) void moveDomain(focusKey, shownDomains, domainId, offset);
        }}
        onDeleteDomain={(domainId) => {
          if (focusKey) void removeDomain(focusKey, shownDomains, domainId);
          setDomainUi(null);
        }}
        onAssign={(workspaceKey, domainId) => {
          assignDomain(workspaceKey, domainId);
          setDomainUi(null);
        }}
        theme={theme}
      />
      <WorkspaceActionsMenu
        key={menuState?.ref.key ?? "closed"}
        reference={menuState?.ref ?? null}
        initialPage={menuState?.page ?? "menu"}
        forest={(() => {
          const menuKey = menuState?.ref.key;
          if (!menuKey || pinnedSubtreeKeys.has(menuKey) || !projectTree) return globalForest;
          if (focusMode && focusKey) {
            const focused = forestByProject.get(focusKey);
            if (focused?.nodeByKey.has(menuKey)) return focused;
          }
          const projectKey = globalForest.nodeByKey.get(menuKey)?.workspace.projectKey;
          if (projectKey) {
            const perProject = forestByProject.get(projectKey);
            if (perProject?.nodeByKey.has(menuKey)) return perProject;
          }
          return globalForest;
        })()}
        maxDepth={settings.maxHierarchyDepth}
        anchor={menuAnchor}
        onClose={() => setMenuState(null)}
        theme={theme}
      />
    </View>
  );
}
