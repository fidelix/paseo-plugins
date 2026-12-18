/**
 * Frozen contract for the Orca-style workspace forest engine.
 *
 * Ordering pipeline:
 * 1. `buildProjectForest(...)` resolves workspace parenting (explicit `fdx.parentWorkspaceId`,
 *    explicit `fdx.detached`, and Paseo's native `parentWorkspace`), clamps deep chains to
 *    `maxDepth` (default 3, configurable to 4), attaches cross-project / cross-domain badges,
 *    rolls up `familyUrgent` and `familyStale`, and produces `{ pinned, roots, nodeByKey }`.
 * 2. The Domains layer groups `forest.roots` into unassigned (top of project, right below
 *    Pinned) followed by Domain sections, applying the 5-day stale fold using `node.familyStale`.
 */

export const MAX_HIERARCHY_DEPTH_DEFAULT = 3 as const;
export const MAX_HIERARCHY_DEPTH_OPTIONS = [3, 4] as const;
export type MaxHierarchyDepth = (typeof MAX_HIERARCHY_DEPTH_OPTIONS)[number];

/** Ordered from highest urgency to lowest urgency. */
export type ForestUrgency = "needs_input" | "failed" | "running" | "attention" | "idle";

export const FOREST_URGENCY_RANK: Readonly<Record<ForestUrgency, number>> = {
  idle: 0,
  attention: 1,
  running: 2,
  failed: 3,
  needs_input: 4,
};

/** Returns the more urgent of two statuses. */
export function moreUrgent(a: ForestUrgency, b: ForestUrgency): ForestUrgency {
  return FOREST_URGENCY_RANK[a] >= FOREST_URGENCY_RANK[b] ? a : b;
}

export interface DescendantStatusCounts {
  readonly needsInput: number;
  readonly failed: number;
  readonly running: number;
  readonly attention: number;
  readonly idle: number;
  readonly total: number;
}

export const EMPTY_DESCENDANT_STATUS_COUNTS: DescendantStatusCounts = {
  needsInput: 0,
  failed: 0,
  running: 0,
  attention: 0,
  idle: 0,
  total: 0,
};

/** Geometry for Orca-style vertical rails, tee/elbow connectors, and downward stem. */
export interface LineageGuides {
  /** For each ancestor depth `0 .. depth - 1`, true if a vertical rail continues past this row. */
  readonly rails: readonly boolean[];
  /** Connector into this row: `"none"` at root (depth 0), `"tee"` (├) when siblings follow, `"elbow"` (└) for last child. */
  readonly connector: "none" | "tee" | "elbow";
  /** True when this row has visible expanded children directly beneath it. */
  readonly hasDownwardStem: boolean;
}

/** Shown on a nested child only when its project differs from its direct parent's project. */
export interface CrossProjectBadge {
  readonly projectKey: string;
  readonly projectName: string;
}

/** Shown on a nested child when it carries an explicit domain different from its parent's domain. */
export interface CrossDomainBadge {
  readonly domainId: string;
}

/**
 * Shown on a root workspace when viewed inside its own project while its parent lives in
 * another project, offering a direct jump to the parent workspace.
 */
export interface AdoptedFromPointer {
  readonly parentWorkspaceKey: string;
  readonly parentWorkspaceId: string;
  readonly parentHostId: string;
  readonly parentTitle: string;
  readonly parentProjectKey: string;
  readonly parentProjectName: string;
}

/**
 * Shown on a node whose native ancestry exceeded `maxDepth` and was clamped to `maxDepth - 1`.
 */
export interface ClampedViaPointer {
  readonly immediateParentKey: string;
  readonly immediateParentId: string;
  readonly immediateParentTitle: string;
  readonly skippedLevels: number;
}

/** Minimal workspace shape consumed by `buildProjectForest`. */
export interface ForestWorkspaceInput {
  readonly key: string;
  readonly id: string;
  readonly hostId: string;
  readonly title: string;
  readonly projectKey: string;
  readonly projectName: string;
  readonly pinned: boolean;
  readonly nativeParentWorkspaceId: string | null;
  /** Host-qualified workspace key obtained from the creating agent on another host. */
  readonly remoteParentKey?: string | null;
  readonly metadata: Readonly<Record<string, unknown>> | null | undefined;
  readonly urgency: ForestUrgency;
  /** True when this workspace alone qualifies as stale (e.g. >5 days idle and not pending). */
  readonly isStale: boolean;
  /** True when this workspace is pending (running, needs_input, failed, or unread attention). */
  readonly isPending: boolean;
  /** Live agents residing directly inside this workspace (strictly local, never child worktrees). */
  readonly localAgentCount: number;
  /** Most urgent status across local agents directly inside this workspace. */
  readonly localAgentUrgent: ForestUrgency;
}

/** One node in the resolved workspace forest. */
export interface ForestNode<TWorkspace extends ForestWorkspaceInput = ForestWorkspaceInput> {
  readonly workspace: TWorkspace;
  /** 0 = root, 1 = child, 2 = grandchild, 3 = great-grandchild (when `maxDepth === 4`). */
  readonly depth: number;
  readonly parentKey: string | null;
  readonly crossHost: boolean;
  readonly children: readonly ForestNode<TWorkspace>[];
  /** Total recursive count of descendant workspaces under this node. */
  readonly descendantCount: number;
  readonly descendantStatusCounts: DescendantStatusCounts;
  /**
   * Most urgent status across this node, its local agents, and all descendants.
   * Always computed so a parent with running/blocked children never appears idle even when
   * the optional "N children" pill is turned off.
   */
  readonly familyUrgent: ForestUrgency;
  /** True only when this workspace and every descendant are stale and non-pending. */
  readonly familyStale: boolean;
  /** Live local agents running directly inside this workspace (strictly local). */
  readonly localAgentCount: number;
  readonly localAgentUrgent: ForestUrgency;
  readonly crossProjectBadge: CrossProjectBadge | null;
  readonly crossDomainBadge: CrossDomainBadge | null;
  readonly adoptedFrom: AdoptedFromPointer | null;
  readonly clampedVia: ClampedViaPointer | null;
  readonly guides: LineageGuides;
}

export interface BuildProjectForestInput<
  TWorkspace extends ForestWorkspaceInput = ForestWorkspaceInput,
> {
  /** Active project key in the project switcher, or `null` when viewing all projects / Essentials. */
  readonly activeProjectKey: string | null;
  /** All workspaces across visible hosts (needed to resolve cross-project parents & descendants). */
  readonly allWorkspaces: readonly TWorkspace[];
  /** Maximum total hierarchy depth (default `3`, configurable to `4`). */
  readonly maxDepth?: MaxHierarchyDepth;
  /** Set of workspace keys whose child subtree is expanded (determines `guides.hasDownwardStem`). */
  readonly expandedChildrenKeys?: ReadonlySet<string>;
  /** Optional sibling comparator (defaults to preserving input order). */
  readonly compareSiblings?: (a: TWorkspace, b: TWorkspace) => number;
}

export interface ProjectForest<TWorkspace extends ForestWorkspaceInput = ForestWorkspaceInput> {
  /** Pinned root trees (pinning a parent keeps its descendants nested beneath it). */
  readonly pinned: readonly ForestNode<TWorkspace>[];
  /** Unpinned root trees ready for Domain grouping and 5-day stale folding. */
  readonly roots: readonly ForestNode<TWorkspace>[];
  /** Lookup map from workspace key to its node in this forest. */
  readonly nodeByKey: ReadonlyMap<string, ForestNode<TWorkspace>>;
}
