import {
  type AdoptedFromPointer,
  type BuildProjectForestInput,
  type ClampedViaPointer,
  type CrossDomainBadge,
  type CrossProjectBadge,
  type DescendantStatusCounts,
  type ForestNode,
  type ForestUrgency,
  type ForestWorkspaceInput,
  type LineageGuides,
  MAX_HIERARCHY_DEPTH_DEFAULT,
  type MaxHierarchyDepth,
  type ProjectForest,
  moreUrgent,
} from "./forest";
import { type FdxMetadata, readFdxMetadata } from "./metadata-keys";

function hostWorkspaceKey(hostId: string, id: string): string {
  return `${hostId}\u0000${id}`;
}

interface ResolvedWorkspace<TWorkspace extends ForestWorkspaceInput> {
  readonly ws: TWorkspace;
  readonly fdx: FdxMetadata;
  /** Resolved host-qualified parent key in `allWorkspaces`, after `fdx.detached` / `fdx.parentWorkspaceId` / native fallback + cycle breaking. */
  parentKey: string | null;
}

interface MutableNode<TWorkspace extends ForestWorkspaceInput> {
  readonly ws: TWorkspace;
  readonly fdx: FdxMetadata;
  readonly depth: number;
  readonly parentKey: string | null;
  readonly adoptedFrom: AdoptedFromPointer | null;
  readonly clampedVia: ClampedViaPointer | null;
  readonly crossProjectBadge: CrossProjectBadge | null;
  readonly crossDomainBadge: CrossDomainBadge | null;
  readonly children: MutableNode<TWorkspace>[];
}

function addUrgencyToCounts(
  counts: { needsInput: number; failed: number; running: number; attention: number; idle: number; total: number },
  urgency: ForestUrgency,
): void {
  counts.total += 1;
  switch (urgency) {
    case "needs_input":
      counts.needsInput += 1;
      break;
    case "failed":
      counts.failed += 1;
      break;
    case "running":
      counts.running += 1;
      break;
    case "attention":
      counts.attention += 1;
      break;
    case "idle":
      counts.idle += 1;
      break;
  }
}

function mergeCounts(
  target: { needsInput: number; failed: number; running: number; attention: number; idle: number; total: number },
  source: DescendantStatusCounts,
): void {
  target.needsInput += source.needsInput;
  target.failed += source.failed;
  target.running += source.running;
  target.attention += source.attention;
  target.idle += source.idle;
  target.total += source.total;
}

/**
 * Builds the Orca-style workspace forest for either a single project (`activeProjectKey`)
 * or all projects (`activeProjectKey === null`).
 *
 * Pure function with zero React/RN/Node dependencies — runs identically in client, server,
 * and unit tests.
 */
export function buildProjectForest<TWorkspace extends ForestWorkspaceInput>(
  input: BuildProjectForestInput<TWorkspace>,
): ProjectForest<TWorkspace> {
  const maxDepth: MaxHierarchyDepth = input.maxDepth ?? MAX_HIERARCHY_DEPTH_DEFAULT;
  const maxRenderedDepth = maxDepth - 1;
  const expanded = input.expandedChildrenKeys;
  const compare = input.compareSiblings;

  const byKey = new Map<string, ResolvedWorkspace<TWorkspace>>();
  const byHostId = new Map<string, ResolvedWorkspace<TWorkspace>>();
  const orderIndex = new Map<string, number>();

  input.allWorkspaces.forEach((ws, index) => {
    const resolved: ResolvedWorkspace<TWorkspace> = {
      ws,
      fdx: readFdxMetadata(ws.metadata),
      parentKey: null,
    };
    byKey.set(ws.key, resolved);
    byHostId.set(hostWorkspaceKey(ws.hostId, ws.id), resolved);
    orderIndex.set(ws.key, index);
  });

  // 1. Resolve raw parent per workspace using precedence: fdx.detached > fdx.parentWorkspaceId > nativeParentWorkspaceId.
  for (const item of byKey.values()) {
    if (item.fdx.detached) {
      item.parentKey = null;
      continue;
    }
    const explicit = item.fdx.parentWorkspaceId;
    const parentId = explicit ?? item.ws.nativeParentWorkspaceId;
    const hostId = (explicit && item.fdx.parentHostId) || item.ws.hostId;
    // Never fall back to a different host when a specified parent goes offline.
    const parent = parentId
      ? byHostId.get(hostWorkspaceKey(hostId, parentId))
      : item.ws.remoteParentKey ? byKey.get(item.ws.remoteParentKey) : undefined;
    item.parentKey = parent && parent.ws.key !== item.ws.key ? parent.ws.key : null;
  }

  // 2. Break any parent cycles deterministically without dropping any workspace.
  //    State: 0 = unvisited, 1 = visiting (on current stack), 2 = verified acyclic.
  const visitState = new Map<string, 0 | 1 | 2>();
  for (const key of byKey.keys()) {
    if (visitState.get(key) === 2) continue;
    const path: string[] = [];
    let cursor: string | null = key;
    while (cursor !== null) {
      const state = visitState.get(cursor) ?? 0;
      if (state === 2) break;
      if (state === 1) {
        // Found cycle: detach the node whose edge closed the cycle (last item in `path`).
        const breakerKey = path[path.length - 1];
        const breaker = byKey.get(breakerKey);
        if (breaker) breaker.parentKey = null;
        break;
      }
      visitState.set(cursor, 1);
      path.push(cursor);
      cursor = byKey.get(cursor)?.parentKey ?? null;
    }
    for (const visitedKey of path) visitState.set(visitedKey, 2);
  }

  // 3. Index full parent -> children adjacency list (ordered).
  const sortList = (items: ResolvedWorkspace<TWorkspace>[]): ResolvedWorkspace<TWorkspace>[] => {
    if (compare) {
      return [...items].sort((a, b) => {
        const diff = compare(a.ws, b.ws);
        return diff !== 0 ? diff : (orderIndex.get(a.ws.key) ?? 0) - (orderIndex.get(b.ws.key) ?? 0);
      });
    }
    return [...items].sort((a, b) => (orderIndex.get(a.ws.key) ?? 0) - (orderIndex.get(b.ws.key) ?? 0));
  };

  const rawChildrenByParent = new Map<string, ResolvedWorkspace<TWorkspace>[]>();
  for (const item of byKey.values()) {
    if (!item.parentKey) continue;
    let list = rawChildrenByParent.get(item.parentKey);
    if (!list) {
      list = [];
      rawChildrenByParent.set(item.parentKey, list);
    }
    list.push(item);
  }
  for (const [parentKey, list] of rawChildrenByParent) {
    rawChildrenByParent.set(parentKey, sortList(list));
  }

  // Helper: checks if an item has any ancestor inside `activeProjectKey`.
  const hasAncestorInProject = (item: ResolvedWorkspace<TWorkspace>, projectKey: string): boolean => {
    let cursor = item.parentKey;
    while (cursor !== null) {
      const parent = byKey.get(cursor);
      if (!parent) break;
      if (parent.ws.projectKey === projectKey) return true;
      cursor = parent.parentKey;
    }
    return false;
  };

  // Helper: checks if an item has any pinned ancestor that is already visible in this view.
  const hasVisiblePinnedAncestor = (
    item: ResolvedWorkspace<TWorkspace>,
    eligibleKeys: ReadonlySet<string>,
  ): boolean => {
    let cursor = item.parentKey;
    while (cursor !== null) {
      const parent = byKey.get(cursor);
      if (!parent) break;
      if (parent.ws.pinned && eligibleKeys.has(parent.ws.key)) return true;
      cursor = parent.parentKey;
    }
    return false;
  };

  // 4. Identify root candidates for this view (`activeProjectKey` or all projects).
  const activeProject = input.activeProjectKey;
  const visibleRootCandidates: ResolvedWorkspace<TWorkspace>[] = [];
  const adoptedParentByRootKey = new Map<string, ResolvedWorkspace<TWorkspace>>();

  if (activeProject === null) {
    for (const item of byKey.values()) {
      if (item.parentKey === null) {
        visibleRootCandidates.push(item);
      }
    }
  } else {
    for (const item of byKey.values()) {
      if (item.ws.projectKey !== activeProject) continue;
      if (item.parentKey === null) {
        visibleRootCandidates.push(item);
      } else if (!hasAncestorInProject(item, activeProject)) {
        // Parent lives in another project: promote to root in this project with `adoptedFrom`.
        const realParent = byKey.get(item.parentKey);
        if (realParent) adoptedParentByRootKey.set(item.ws.key, realParent);
        visibleRootCandidates.push(item);
      }
    }
  }

  // Collect all keys reachable from the view's roots (including cross-project descendants).
  const reachableKeys = new Set<string>();
  const markReachable = (item: ResolvedWorkspace<TWorkspace>) => {
    if (reachableKeys.has(item.ws.key)) return;
    reachableKeys.add(item.ws.key);
    for (const child of rawChildrenByParent.get(item.ws.key) ?? []) {
      markReachable(child);
    }
  };
  for (const root of visibleRootCandidates) markReachable(root);

  // Any pinned workspace reachable in this view whose own ancestors aren't pinned becomes a pinned root
  // (pinning brings its descendants along).
  const pinnedRootKeys = new Set<string>();
  for (const key of reachableKeys) {
    const item = byKey.get(key)!;
    if (item.ws.pinned && !hasVisiblePinnedAncestor(item, reachableKeys)) {
      pinnedRootKeys.add(key);
    }
  }

  // 5. Build clamped MutableNode trees.
  const placedKeys = new Set<string>();

  const buildSubtree = (
    rootItem: ResolvedWorkspace<TWorkspace>,
    adoptedParent: ResolvedWorkspace<TWorkspace> | null,
  ): MutableNode<TWorkspace> => {
    placedKeys.add(rootItem.ws.key);

    const adoptedFrom: AdoptedFromPointer | null = adoptedParent
      ? {
          parentWorkspaceKey: adoptedParent.ws.key,
          parentWorkspaceId: adoptedParent.ws.id,
          parentHostId: adoptedParent.ws.hostId,
          parentTitle: adoptedParent.ws.title,
          parentProjectKey: adoptedParent.ws.projectKey,
          parentProjectName: adoptedParent.ws.projectName,
        }
      : null;

    const rootNode: MutableNode<TWorkspace> = {
      ws: rootItem.ws,
      fdx: rootItem.fdx,
      depth: 0,
      parentKey: null,
      adoptedFrom,
      clampedVia: null,
      crossProjectBadge: null,
      crossDomainBadge: null,
      children: [],
    };

    /**
     * Depth-first attachment with maxDepth clamping:
     * - `attachTarget` is the rendered parent node (depth <= maxRenderedDepth - 1).
     * - `trueParent` is the workspace's real logical parent.
     * - `trueDepth` is the true distance from `rootItem`.
     */
    const attachChildren = (
      trueParent: ResolvedWorkspace<TWorkspace>,
      attachTarget: MutableNode<TWorkspace>,
      trueDepthOfChildren: number,
    ): void => {
      const rawChildren = rawChildrenByParent.get(trueParent.ws.key) ?? [];
      for (const child of rawChildren) {
        // Do not steal a pinned root into an unpinned ancestor's subtree.
        if (pinnedRootKeys.has(child.ws.key) && !rootItem.ws.pinned) continue;
        if (placedKeys.has(child.ws.key)) continue;
        placedKeys.add(child.ws.key);

        const clamped = trueDepthOfChildren > maxRenderedDepth;
        const renderedDepth = clamped ? maxRenderedDepth : trueDepthOfChildren;

        const crossProjectBadge: CrossProjectBadge | null =
          child.ws.projectKey !== trueParent.ws.projectKey
            ? { projectKey: child.ws.projectKey, projectName: child.ws.projectName }
            : null;

        const crossDomainBadge: CrossDomainBadge | null =
          trueParent.fdx.domain !== null &&
          child.fdx.domain !== null &&
          child.fdx.domain !== trueParent.fdx.domain
            ? { domainId: child.fdx.domain }
            : null;

        const clampedVia: ClampedViaPointer | null = clamped
          ? {
              immediateParentKey: trueParent.ws.key,
              immediateParentId: trueParent.ws.id,
              immediateParentTitle: trueParent.ws.title,
              skippedLevels: trueDepthOfChildren - maxRenderedDepth,
            }
          : null;

        const childNode: MutableNode<TWorkspace> = {
          ws: child.ws,
          fdx: child.fdx,
          depth: renderedDepth,
          parentKey: attachTarget.ws.key,
          adoptedFrom: null,
          clampedVia,
          crossProjectBadge,
          crossDomainBadge,
          children: [],
        };

        attachTarget.children.push(childNode);

        // If `childNode` is still above the max rendered depth, its children attach directly under `childNode`.
        // Otherwise, its children clamp onto the same `attachTarget` right after `childNode` (preserving DFS locality!).
        const nextAttachTarget = renderedDepth < maxRenderedDepth ? childNode : attachTarget;
        attachChildren(child, nextAttachTarget, trueDepthOfChildren + 1);
      }
    };

    attachChildren(rootItem, rootNode, 1);
    return rootNode;
  };

  // Build pinned trees first so pinned subtrees are claimed before unpinned roots walk them.
  const sortedPinnedRoots = sortList(
    [...pinnedRootKeys].map((key) => byKey.get(key)!),
  );
  const pinnedMutable: MutableNode<TWorkspace>[] = sortedPinnedRoots.map((item) => {
    // If a pinned child was promoted out of an unpinned parent in a different project, keep its adoptedFrom pointer.
    let adoptedParent = adoptedParentByRootKey.get(item.ws.key) ?? null;
    if (!adoptedParent && item.parentKey !== null) {
      const realParent = byKey.get(item.parentKey);
      if (realParent && realParent.ws.projectKey !== item.ws.projectKey) {
        adoptedParent = realParent;
      }
    }
    return buildSubtree(item, adoptedParent);
  });

  const sortedUnpinnedRoots = sortList(
    visibleRootCandidates.filter((item) => !placedKeys.has(item.ws.key)),
  );
  const unpinnedMutable: MutableNode<TWorkspace>[] = sortedUnpinnedRoots.map((item) =>
    buildSubtree(item, adoptedParentByRootKey.get(item.ws.key) ?? null),
  );

  // 6. Finalize immutable ForestNodes with bottom-up rollups and top-down Orca lineage guides.
  const nodeByKey = new Map<string, ForestNode<TWorkspace>>();

  const finalize = (
    node: MutableNode<TWorkspace>,
    ancestorRails: readonly boolean[],
    isLastSibling: boolean,
  ): ForestNode<TWorkspace> => {
    const isChildrenExpanded =
      node.children.length > 0 && (expanded === undefined || expanded.has(node.ws.key));

    const guides: LineageGuides = {
      rails: node.depth === 0 ? [] : ancestorRails,
      connector: node.depth === 0 ? "none" : isLastSibling ? "elbow" : "tee",
      hasDownwardStem: isChildrenExpanded,
    };

    // Ancestor rails for children of `node`:
    // - At depth 0 (root), children sit at depth 1 and have no ancestor columns to their left (rails = []).
    // - At depth >= 1, children inherit `ancestorRails` plus whether `node` itself has siblings continuing below it.
    const childAncestorRails = node.depth === 0 ? [] : [...ancestorRails, !isLastSibling];

    const finalizedChildren = node.children.map((child, idx) =>
      finalize(child, childAncestorRails, idx === node.children.length - 1),
    );

    const counts = { needsInput: 0, failed: 0, running: 0, attention: 0, idle: 0, total: 0 };
    const ownUrgent = moreUrgent(node.ws.urgency, node.ws.localAgentUrgent);
    let familyUrgent: ForestUrgency = ownUrgent;
    let familyStale = node.ws.isStale && !node.ws.isPending;

    for (const child of finalizedChildren) {
      const childOwnUrgent = moreUrgent(child.workspace.urgency, child.workspace.localAgentUrgent);
      addUrgencyToCounts(counts, childOwnUrgent);
      mergeCounts(counts, child.descendantStatusCounts);
      familyUrgent = moreUrgent(familyUrgent, child.familyUrgent);
      if (!child.familyStale) familyStale = false;
    }

    const finalized: ForestNode<TWorkspace> = {
      workspace: node.ws,
      depth: node.depth,
      parentKey: node.parentKey,
      crossHost: node.parentKey !== null && byKey.get(node.parentKey)?.ws.hostId !== node.ws.hostId,
      children: finalizedChildren,
      descendantCount: counts.total,
      descendantStatusCounts: counts,
      familyUrgent,
      familyStale,
      localAgentCount: node.ws.localAgentCount,
      localAgentUrgent: node.ws.localAgentUrgent,
      crossProjectBadge: node.crossProjectBadge,
      crossDomainBadge: node.crossDomainBadge,
      adoptedFrom: node.adoptedFrom,
      clampedVia: node.clampedVia,
      guides,
    };

    nodeByKey.set(node.ws.key, finalized);
    return finalized;
  };

  const pinned = pinnedMutable.map((node, idx) =>
    finalize(node, [], idx === pinnedMutable.length - 1),
  );
  const roots = unpinnedMutable.map((node, idx) =>
    finalize(node, [], idx === unpinnedMutable.length - 1),
  );

  return { pinned, roots, nodeByKey };
}

/**
 * Flattens forest roots into visible display order (depth-first), skipping descendants
 * of collapsed parents.
 */
export function flattenForestNodes<TWorkspace extends ForestWorkspaceInput>(
  roots: readonly ForestNode<TWorkspace>[],
  isChildrenExpanded: (key: string) => boolean,
): ForestNode<TWorkspace>[] {
  const result: ForestNode<TWorkspace>[] = [];
  const visit = (node: ForestNode<TWorkspace>) => {
    result.push(node);
    if (node.children.length > 0 && isChildrenExpanded(node.workspace.key)) {
      for (const child of node.children) visit(child);
    }
  };
  for (const root of roots) visit(root);
  return result;
}

/**
 * Returns rendered ancestor keys from root down to direct parent for `workspaceKey`
 * (empty array for root nodes or unknown keys). Used to auto-expand collapsed parents
 * when activating a hidden child workspace.
 */
export function getAncestorKeys<TWorkspace extends ForestWorkspaceInput>(
  forest: ProjectForest<TWorkspace>,
  workspaceKey: string,
): string[] {
  const ancestors: string[] = [];
  const seen = new Set<string>([workspaceKey]);
  let cursor = forest.nodeByKey.get(workspaceKey)?.parentKey ?? null;
  while (cursor !== null && !seen.has(cursor)) {
    seen.add(cursor);
    ancestors.push(cursor);
    cursor = forest.nodeByKey.get(cursor)?.parentKey ?? null;
  }
  ancestors.reverse();
  return ancestors;
}

/**
 * Collects all descendant nodes of `node` in post-order (deepest descendants first),
 * suitable for bottom-up safe cascading archive (`Archive with descendants`).
 */
export function collectDescendantNodesPostOrder<TWorkspace extends ForestWorkspaceInput>(
  node: ForestNode<TWorkspace>,
): ForestNode<TWorkspace>[] {
  const result: ForestNode<TWorkspace>[] = [];
  const walk = (current: ForestNode<TWorkspace>) => {
    for (const child of current.children) {
      walk(child);
      result.push(child);
    }
  };
  walk(node);
  return result;
}

export interface ArchivePromotion<TWorkspace extends ForestWorkspaceInput> {
  /** Surviving running descendant whose immediate sidebar parent is being archived. */
  readonly child: ForestNode<TWorkspace>;
  /**
   * Nearest surviving ancestor inside the archived subtree, or `null` when every ancestor
   * up to and including the target root is being archived (promote to root).
   */
  readonly newParent: ForestNode<TWorkspace> | null;
}

export interface ArchiveWithDescendantsPlan<TWorkspace extends ForestWorkspaceInput> {
  /** Non-running workspaces in this sidebar subtree to archive, ordered deepest-first (post-order). */
  readonly toArchive: readonly ForestNode<TWorkspace>[];
  /** Running workspaces in this sidebar subtree that must be skipped (kept alive). */
  readonly skippedRunning: readonly ForestNode<TWorkspace>[];
  /**
   * Surviving running descendants whose immediate sidebar parent is in `toArchive`, so they
   * must be re-parented or detached to root before their parent is archived.
   */
  readonly promotions: readonly ArchivePromotion<TWorkspace>[];
}

/**
 * Plans "Archive with descendants" strictly from the rendered sidebar subtree (`node.children`):
 * - Never includes workspaces detached, reparented, or pinned out of `node`'s sidebar hierarchy.
 * - Archives only workspaces where `isRunning(candidate)` is false, ordered bottom-up.
 * - Keeps every running workspace alive and promotes/re-parents surviving running descendants
 *   whose immediate sidebar parent is being archived.
 */
export function planArchiveWithDescendants<TWorkspace extends ForestWorkspaceInput>(
  node: ForestNode<TWorkspace>,
  isRunning: (candidate: ForestNode<TWorkspace>) => boolean,
): ArchiveWithDescendantsPlan<TWorkspace> {
  const parentInSubtree = new Map<string, ForestNode<TWorkspace>>();
  const indexParents = (current: ForestNode<TWorkspace>) => {
    for (const child of current.children) {
      parentInSubtree.set(child.workspace.key, current);
      indexParents(child);
    }
  };
  indexParents(node);

  const subtreePostOrder = [...collectDescendantNodesPostOrder(node), node];
  const toArchive: ForestNode<TWorkspace>[] = [];
  const skippedRunning: ForestNode<TWorkspace>[] = [];
  const archivedKeys = new Set<string>();

  for (const candidate of subtreePostOrder) {
    if (isRunning(candidate)) {
      skippedRunning.push(candidate);
    } else {
      toArchive.push(candidate);
      archivedKeys.add(candidate.workspace.key);
    }
  }

  const promotions: ArchivePromotion<TWorkspace>[] = [];
  for (const survivor of skippedRunning) {
    if (survivor.workspace.key === node.workspace.key) continue;
    const immediateParent = parentInSubtree.get(survivor.workspace.key);
    if (!immediateParent || !archivedKeys.has(immediateParent.workspace.key)) continue;

    let cursor: ForestNode<TWorkspace> | undefined = parentInSubtree.get(immediateParent.workspace.key);
    let newParent: ForestNode<TWorkspace> | null = null;
    while (cursor) {
      if (!archivedKeys.has(cursor.workspace.key)) {
        newParent = cursor;
        break;
      }
      cursor = parentInSubtree.get(cursor.workspace.key);
    }
    promotions.push({ child: survivor, newParent });
  }

  return { toArchive, skippedRunning, promotions };
}

/** Returns the maximum depth height of `node`'s own subtree (`0` for a leaf). */
export function subtreeHeight<TWorkspace extends ForestWorkspaceInput>(
  node: ForestNode<TWorkspace>,
): number {
  if (node.children.length === 0) return 0;
  let max = 0;
  for (const child of node.children) {
    const h = 1 + subtreeHeight(child);
    if (h > max) max = h;
  }
  return max;
}

/**
 * Returns true if `draggedKey` can be legally re-parented under `targetParentKey`
 * (`null` means detach to root) without creating a cycle, crossing hosts, or exceeding `maxDepth`.
 */
export function canReparentWorkspace<TWorkspace extends ForestWorkspaceInput>(
  forest: ProjectForest<TWorkspace>,
  draggedKey: string,
  targetParentKey: string | null,
  maxDepth: MaxHierarchyDepth = MAX_HIERARCHY_DEPTH_DEFAULT,
): boolean {
  if (targetParentKey === null) return true;
  if (draggedKey === targetParentKey) return false;
  const dragged = forest.nodeByKey.get(draggedKey);
  const target = forest.nodeByKey.get(targetParentKey);
  if (!dragged || !target) return false;
  // Prevent cycles: `targetParentKey` must not be a descendant of `draggedKey`.
  const targetAncestors = getAncestorKeys(forest, targetParentKey);
  if (targetAncestors.includes(draggedKey)) return false;
  // Check depth budget: target is at `target.depth`, dragged will land at `target.depth + 1`,
  // and its deepest leaf will land at `target.depth + 1 + subtreeHeight(dragged)`.
  const resultingMaxDepth = target.depth + 1 + subtreeHeight(dragged);
  return resultingMaxDepth < maxDepth;
}

/** A shared checkout must never move under one agent's parent if other roots are unrelated. */
export function remoteWorkspaceParent(
  roots: readonly { key: string; hostId: string }[],
  parentOf: ReadonlyMap<string, string>,
  workspaceOf: ReadonlyMap<string, { key: string; hostId: string }>,
): string | null {
  let result: string | null = null;
  for (const root of roots) {
    const parentKey = parentOf.get(root.key);
    if (!parentKey) return null;
    const parent = workspaceOf.get(parentKey);
    if (!parent || parent.hostId === root.hostId || (result && result !== parent.key)) return null;
    result = parent.key;
  }
  return result;
}
