import { orderedFields, ROW_FIELDS, type RowField } from "./row-order";
import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { hexColor } from "./colors";
import { filtersSchema } from "./filters";
import { GROUP_COLORS } from "./groups";
import { defineSyncedSettings, syncStamp } from "./synced-settings";

/** Where a row field renders. Line 1 (status dot, title, last activity) is fixed. */
export const FIELD_PLACEMENTS = ["line2", "line3", "hidden"] as const;
export type FieldPlacement = (typeof FIELD_PLACEMENTS)[number];

export { ROW_FIELDS, type RowField } from "./row-order";

export const DEFAULT_FIELD_PLACEMENTS: Readonly<Record<RowField, FieldPlacement>> = {
  host: "line2",
  branch: "hidden",
  project: "hidden",
  pullRequest: "line2",
  checks: "line2",
  services: "line2",
  labels: "line2",
  diffStats: "hidden",
  pluginBadges: "line2",
};

/** Named host tag colors: none (muted text, no fill), the theme accent, or one of the named group colors. */
export const HOST_COLORS = ["none", "accent", ...GROUP_COLORS] as const;
const hostColor = z.union([z.enum(HOST_COLORS), hexColor]);
/** A named host color or a custom `#rrggbb`. */
export type HostColor = z.output<typeof hostColor>;
export const DEFAULT_HOST_COLOR: HostColor = "none";

/** Line 1 text: the workspace title (falling back to its name), its name, or its branch. */
export const TITLE_SOURCES = ["title", "name", "branch"] as const;
export type TitleSource = (typeof TITLE_SOURCES)[number];

/** Checks badge: icon plus text ("passed", "2 failed"), icon only, or hidden. */
export const CHECKS_DISPLAYS = ["iconAndText", "icon", "none"] as const;
export type ChecksDisplay = (typeof CHECKS_DISPLAYS)[number];

/**
 * Sidebar sections, as in Paseo's sidebar grouping: by project (with plugin groups), by status bucket,
 * or one section per label (plus Unlabelled). Pinned workspaces keep their own section in every mode.
 * "focus": one project owns the sidebar, picked in the project switcher, its workspaces grouped by domain.
 */
export const GROUPINGS = ["focus", "project", "status", "label", "ungrouped"] as const;
export type Grouping = (typeof GROUPINGS)[number];

/** Workspace order within a project. */
export const SORT_ORDERS = ["name", "lastActivity", "created", "priority", "statusChange"] as const;
export type SortOrder = (typeof SORT_ORDERS)[number];

/** Density: text size, row height, and workspace indentation. "default" matches the dense layout. */
export const TEXT_SIZES = ["small", "default", "large"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export const ROW_HEIGHTS = ["compact", "default", "comfortable"] as const;
export type RowHeight = (typeof ROW_HEIGHTS)[number];

export const INDENTATIONS = ["small", "medium", "large"] as const;
export type Indentation = (typeof INDENTATIONS)[number];

export interface DensityMetrics {
  /** Title and group heading font size and line height. */
  readonly primaryFontSize: number;
  readonly primaryLineHeight: number;
  /** Secondary lines and diff stats font size and line height. */
  readonly secondaryFontSize: number;
  readonly secondaryLineHeight: number;
  readonly rowMinHeight: number;
  readonly rowPaddingVertical: number;
  readonly lineGap: number;
  /** Left padding of a workspace row. */
  readonly rowIndent: number;
  /** Indentation relative to the largest option (1 at large), for nesting inside groups and subgroups. */
  readonly indentScale: number;
}

const TEXT_METRICS: Record<TextSize, Pick<DensityMetrics, "primaryFontSize" | "primaryLineHeight" | "secondaryFontSize" | "secondaryLineHeight">> = {
  small: { primaryFontSize: 12, primaryLineHeight: 16, secondaryFontSize: 11, secondaryLineHeight: 15 },
  default: { primaryFontSize: 13, primaryLineHeight: 18, secondaryFontSize: 12, secondaryLineHeight: 17 },
  large: { primaryFontSize: 15, primaryLineHeight: 20, secondaryFontSize: 13, secondaryLineHeight: 18 },
};

const ROW_METRICS: Record<RowHeight, Pick<DensityMetrics, "rowMinHeight" | "rowPaddingVertical" | "lineGap">> = {
  compact: { rowMinHeight: 24, rowPaddingVertical: 3, lineGap: 1 },
  default: { rowMinHeight: 28, rowPaddingVertical: 6, lineGap: 2 },
  comfortable: { rowMinHeight: 36, rowPaddingVertical: 10, lineGap: 4 },
};

/** Left edge of the list: heading icons start here. */
export const LIST_INSET = 12;

/** Row indentation past a top-level heading's icon; at small, a row's status dot sits under the heading icon. */
const INDENT_METRICS: Record<Indentation, number> = { small: 0, medium: 8, large: 16 };
/** Width of a row's status slot, which centers under the heading icon. */
const STATUS_SLOT = 16;

export function densityMetrics(settings: DisplaySettings, base = 14): DensityMetrics {
  const original = TEXT_METRICS[settings.textSize];
  const delta = base - 14;
  const text = {
    primaryFontSize: Math.max(10, original.primaryFontSize + delta),
    secondaryFontSize: Math.max(10, original.secondaryFontSize + delta),
    primaryLineHeight: Math.max(14, original.primaryLineHeight + delta),
    secondaryLineHeight: Math.max(14, original.secondaryLineHeight + delta),
  };
  const indent = INDENT_METRICS[settings.indentation];
  return {
    ...text,
    ...ROW_METRICS[settings.rowHeight],
    rowIndent: LIST_INSET + Math.round((text.primaryFontSize - STATUS_SLOT) / 2) + indent,
    indentScale: (indent + 8) / (INDENT_METRICS.large + 8),
  };
}

const placement = z.enum(FIELD_PLACEMENTS);

/** Synced (shared across devices) display preferences. Filters stay per device (`filterSettings`). */
export const displaySettings = defineSyncedSettings({
  id: "display",
  version: 1,
  schema: z.object({
    fieldOrder: z.array(z.enum(ROW_FIELDS)).default([]),
    fields: z
      .object({
        host: placement.default(DEFAULT_FIELD_PLACEMENTS.host),
        branch: placement.default(DEFAULT_FIELD_PLACEMENTS.branch),
        project: placement.default(DEFAULT_FIELD_PLACEMENTS.project),
        pullRequest: placement.default(DEFAULT_FIELD_PLACEMENTS.pullRequest),
        checks: placement.default(DEFAULT_FIELD_PLACEMENTS.checks),
        services: placement.default(DEFAULT_FIELD_PLACEMENTS.services),
        labels: placement.default(DEFAULT_FIELD_PLACEMENTS.labels),
        diffStats: placement.default(DEFAULT_FIELD_PLACEMENTS.diffStats),
        pluginBadges: placement.default(DEFAULT_FIELD_PLACEMENTS.pluginBadges),
      })
      .default({ ...DEFAULT_FIELD_PLACEMENTS }),
    title: z.enum(TITLE_SOURCES).default("title"),
    grouping: z.enum(GROUPINGS).default("focus").catch("focus"),
    checksDisplay: z.enum(CHECKS_DISPLAYS).default("iconAndText"),
    // `catch`: a stored "manual" value from before the Manual order switch falls back to the default.
    sort: z.enum(SORT_ORDERS).default("lastActivity").catch("lastActivity"),
    /** Drag workspaces into a saved order per project; workspaces not yet dragged keep their `sort` slot. */
    manualOrder: z.boolean().default(true),
    /** With workspaces on several hosts: split ungrouped projects by host and tag rows with their host (`fields.host`). */
    showHosts: z.boolean().default(true),
    /** Host tag color per host, keyed by server id; unset hosts use `DEFAULT_HOST_COLOR` (`"none"`). */
    hostColors: z.record(z.string(), hostColor).default({}),
    /** Show workspaces marked as background. */
    showBackground: z.boolean().default(false),
    /** Show the last activity time on the right of line 1. */
    showLastActivity: z.boolean().default(true),
    /** The workspace count chip on project headings. */
    showProjectCounts: z.boolean().default(false),
    textSize: z.enum(TEXT_SIZES).default("default"),
    rowHeight: z.enum(ROW_HEIGHTS).default("default"),
    indentation: z.enum(INDENTATIONS).default("small"),
    /** Most rows a project or label section shows; the rest wait behind "Show more". Status sections and Pinned are never capped. */
    sectionRowLimit: z.number().int().min(1).max(99).default(6),
    /** Rows with no activity this many days hide behind "Show more"; 0 disables the age limit. */
    sectionAgeLimitDays: z.number().int().min(0).max(365).default(30),
    /** In project grouping, list a workspace started by another workspace's agent under that workspace. */
    nestSubAgents: z.boolean().default(true),
    /** Maximum total hierarchy levels (3: Root -> Child -> Grandchild; 4 adds Great-grandchild). */
    maxHierarchyDepth: z.union([z.literal(3), z.literal(4)]).default(3),
    /**
     * Lifecycle stage progress bar on line 2 and hover cards (Ideation, Implementation, Review, CI, Post). Off by
     * default. Renamed from `showStage`, which saved `true` for everyone while it defaulted on, so the old value is
     * ignored and the bar starts hidden until turned on again.
     */
    showStageTrack: z.boolean().default(false),
    /** Show the dedicated "N children" rollup chip below line 2 on parent workspaces. */
    showChildrenChip: z.boolean().default(true),
    /** Start child workspace subtrees collapsed by default. */
    childrenCollapsedByDefault: z.boolean().default(false),
    /** Automatically expand the local agent drawer when a workspace has more than one live local agent. */
    autoExpandMultiAgent: z.boolean().default(false),
    /** Nested workspace rows use the same lines as top-level rows; off, they show line 1 only. */
    fullNestedRows: z.boolean().default(false),
    /** Workspace rows expand to their agents, and agent rows to the sub-agents they started. */
    showAgents: z.boolean().default(true),
    /** The search field in the view header. Hidden, it leaves only the header buttons and matches nothing. */
    showSearch: z.boolean().default(false),
    /** The Needs you section above Pinned: agents blocked on a question, plan, or permission prompt, or after a failure. */
    showNeedsYou: z.boolean().default(true),
    updatedAt: syncStamp,
  }),
});

/** Device-scoped host, project, and label filters (empty lists mean "all"). */
export const filterSettings = defineSettings({
  id: "filters",
  scope: "device",
  version: 1,
  schema: z.object({
    filters: filtersSchema,
  }),
});

export type DisplaySettings = z.output<typeof displaySettings.device.schema>;

/** Fields placed on the given line, in render order. */
export function fieldsOnLine(settings: DisplaySettings, line: "line2" | "line3"): RowField[] {
  return orderedFields(settings.fieldOrder).filter((field) => settings.fields[field] === line);
}
