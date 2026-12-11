import type { DropIntent } from "../shared/drag-intent";
import { MAX_HIERARCHY_DEPTH_DEFAULT, type MaxHierarchyDepth } from "../shared/forest";

/** A vertical extent in content coordinates. */
export interface Span {
  y: number;
  height: number;
}

/**
 * Where a drop lands:
 * - `position`: a new index for a group, subgroup, pinned workspace, or project within its container;
 * - `group`: a destination group or subgroup (`null`: ungrouped) for a project;
 * - `domain`: a destination domain (`null`: Unassigned) for a workspace in Focus mode;
 * - `nest`: under another workspace (as its last child);
 * - `place`: at a spot in the tree (under `parentKey`, `null` for top level, before `beforeKey`, `null` for last).
 * `y` and `depth` place the indicator.
 */
export type DropTarget =
  | { kind: "position"; index: number }
  | { kind: "group"; groupId: string | null }
  | {
      kind: "domain";
      domainId: string | null;
      label: string;
      y: number;
      height: number;
      /** True when committing the drop also detaches a nested child workspace to root. */
      willDetach: boolean;
    }
  | { kind: "nest"; parentKey: string; y: number; height: number; depth: number; intent?: DropIntent }
  | {
      kind: "place";
      parentKey: string | null;
      beforeKey: string | null;
      /** Explicit target domain when placing a root row inside Focus mode. */
      domainId?: string | null;
      y: number;
      depth: number;
      intent?: DropIntent;
    };

/** A workspace row as displayed in its project, in order, depth first. */
export interface TreeRow {
  readonly key: string;
  readonly parentKey: string | null;
  readonly depth: number;
}

/** A workspace row in Focus mode, tagged with its root's resolved domain (`null`: Unassigned). */
export interface DomainTreeRow extends TreeRow {
  readonly domainId: string | null;
}

/** A rendered domain drop zone in Focus mode (including Unassigned and empty/collapsed domains). */
export interface DomainZone {
  /** Domain id, or `null` for Unassigned. */
  readonly domainId: string | null;
  /** Human-readable label shown in the drop badge (e.g. "People", "Unassigned"). */
  readonly label: string;
  /** Header bounds in content coordinates, or `null` when the zone has no header row (Unassigned / tray chip). */
  readonly headerSpan: Span | null;
  /** Full vertical bounds of the zone in content coordinates. */
  readonly sectionSpan: Span;
  /** True for collapsed domains and bottom drop-tray chips: hovering anywhere targets the domain itself. */
  readonly headerOnly: boolean;
}

/** Horizontal pointer travel that moves a workspace drop one level in or out. */
const DEPTH_STEP = 16;
/** Share of a row's height, from its top and from its bottom, that drops beside it rather than into it. */
const EDGE_BAND = 0.28;
/** Minimum horizontal pull right (px) required to explicitly nest under a workspace in a DIFFERENT domain. */
export const CROSS_DOMAIN_NEST_DX = 28;
/** Vertical snap margin (px) around domain sections so small gaps between sections never become dead zones. */
const DOMAIN_SNAP_MARGIN = 28;

/**
 * Where a dragged workspace would land with the pointer at `pointer`, given the project's rows without the dragged
 * one and its subtree. `rowAt` gives each row's top and own height (without its children), in content coordinates.
 * Between two rows, the pointer's sideways travel (`dx` from where the drag started at `startDepth`) picks the level:
 * the drop can sit as deep as the row above (capped at `maxAllowedDepth`) or as shallow as the row below.
 */
export function workspaceDropTarget(
  rows: readonly TreeRow[],
  rowAt: (key: string) => Span | null,
  pointer: number,
  startDepth: number,
  dx: number,
  maxDepth: MaxHierarchyDepth = MAX_HIERARCHY_DEPTH_DEFAULT,
  draggedSubtreeHeight = 0,
): DropTarget | null {
  if (rows.length === 0) return null;
  const maxAllowedDepth = Math.max(0, maxDepth - 1 - draggedSubtreeHeight);
  const gap = (index: number, y: number): DropTarget => {
    const above = rows[index - 1];
    const below = rows[index];
    const rawDeepest = above ? above.depth + (below && below.depth > above.depth ? 1 : 0) : 0;
    const deepest = Math.min(rawDeepest, maxAllowedDepth);
    const shallowest = below ? Math.min(below.depth, deepest) : 0;
    const wanted = startDepth + Math.round(dx / DEPTH_STEP);
    const depth = Math.max(shallowest, Math.min(deepest, wanted));
    let parentKey: string | null = null;
    if (above && depth > 0) {
      // The ancestor of the row above (or that row) one level above the drop.
      let cursor: TreeRow | undefined = above;
      const byKey = new Map(rows.map((row) => [row.key, row]));
      while (cursor && cursor.depth > depth - 1) cursor = cursor.parentKey ? byKey.get(cursor.parentKey) : undefined;
      parentKey = cursor?.key ?? null;
    }
    const beforeKey = below && below.depth === depth && below.parentKey === parentKey ? below.key : null;
    const intent: DropIntent = {
      kind: "between",
      parentWorkspaceKey: parentKey,
      domainId: null,
      beforeKey,
      afterKey: above && above.depth === depth && above.parentKey === parentKey ? above.key : null,
    };
    return { kind: "place", parentKey, beforeKey, y, depth, intent };
  };
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const span = rowAt(row.key);
    if (!span || pointer >= span.y + span.height) continue;
    if (pointer < span.y) return gap(index, span.y);
    const fraction = (pointer - span.y) / span.height;
    if (fraction < EDGE_BAND) return gap(index, span.y);
    if (fraction > 1 - EDGE_BAND) return gap(index + 1, span.y + span.height);
    // Cannot nest under a row if the dragged item (+ its subtree) would exceed `maxDepth`.
    if (row.depth + 1 > maxAllowedDepth) {
      return fraction < 0.5 ? gap(index, span.y) : gap(index + 1, span.y + span.height);
    }
    return { kind: "nest", parentKey: row.key, y: span.y, height: span.height, depth: row.depth };
  }
  const last = rowAt(rows[rows.length - 1].key);
  return last ? gap(rows.length, last.y + last.height) : null;
}

const spanDistance = (span: Span, pointer: number): number =>
  pointer < span.y ? span.y - pointer : pointer > span.y + span.height ? pointer - (span.y + span.height) : 0;

/**
 * Domain-aware drop resolution for Focus mode:
 * - Hovering a domain header, a collapsed domain, or an empty/Unassigned drop chip ALWAYS targets that domain
 *   (`kind: "domain"`), detaching nested children to root.
 * - Dragging into a DIFFERENT domain targets the entire destination domain cleanly without accidental nesting
 *   or leaking into neighbor domains. Pulling deliberately right (`dx >= CROSS_DOMAIN_NEST_DX`) over a specific
 *   workspace row in that domain still allows explicit nesting under it.
 * - Dragging within the SAME domain scopes sibling reordering and nesting strictly to that domain's rows so
 *   dropping at the bottom of Domain A never teleports into Domain B.
 */
export function domainWorkspaceDropTarget({
  zones,
  rows,
  rowAt,
  pointer,
  draggedDomainId,
  draggedDepth,
  dx,
  maxDepth = MAX_HIERARCHY_DEPTH_DEFAULT,
  draggedSubtreeHeight = 0,
}: {
  zones: readonly DomainZone[];
  rows: readonly DomainTreeRow[];
  rowAt: (key: string) => Span | null;
  pointer: number;
  draggedDomainId: string | null;
  draggedDepth: number;
  dx: number;
  maxDepth?: MaxHierarchyDepth;
  draggedSubtreeHeight?: number;
}): DropTarget | null {
  if (zones.length === 0) return null;

  let matched: DomainZone | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const zone of zones) {
    const dist = spanDistance(zone.sectionSpan, pointer);
    if (dist === 0) {
      matched = zone;
      bestDistance = 0;
      break;
    }
    if (dist < bestDistance) {
      bestDistance = dist;
      matched = zone;
    }
  }
  if (!matched || bestDistance > DOMAIN_SNAP_MARGIN) return null;

  const asDomainDrop = (zone: DomainZone): DropTarget | null => {
    if (zone.domainId === draggedDomainId && draggedDepth === 0) return null;
    return {
      kind: "domain",
      domainId: zone.domainId,
      label: zone.label,
      y: zone.sectionSpan.y,
      height: zone.sectionSpan.height,
      willDetach: draggedDepth > 0,
    };
  };

  if (
    matched.headerOnly ||
    (matched.headerSpan !== null &&
      pointer >= matched.headerSpan.y &&
      pointer <= matched.headerSpan.y + matched.headerSpan.height)
  ) {
    return asDomainDrop(matched);
  }

  const maxAllowedDepth = Math.max(0, maxDepth - 1 - draggedSubtreeHeight);
  const zoneRows = rows.filter((row) => row.domainId === matched.domainId);

  // Moving into a DIFFERENT domain: treat the entire domain section as a calm, unmistakable domain drop target.
  // Only opt into nesting under a specific workspace if the user explicitly pulls right over that row.
  if (matched.domainId !== draggedDomainId) {
    if (dx >= CROSS_DOMAIN_NEST_DX) {
      for (const row of zoneRows) {
        const span = rowAt(row.key);
        if (!span) continue;
        if (pointer >= span.y && pointer <= span.y + span.height && row.depth + 1 <= maxAllowedDepth) {
          return { kind: "nest", parentKey: row.key, y: span.y, height: span.height, depth: row.depth };
        }
      }
    }
    return asDomainDrop(matched);
  }

  // Reordering / nesting within the SAME domain, strictly isolated from neighboring domains.
  const within = workspaceDropTarget(
    zoneRows,
    rowAt,
    pointer,
    draggedDepth,
    dx,
    maxDepth,
    draggedSubtreeHeight,
  );
  if (!within) return null;
  if (within.kind === "place") {
    return {
      ...within,
      domainId: matched.domainId,
      intent:
        within.intent?.kind === "between" ? { ...within.intent, domainId: matched.domainId } : within.intent,
    };
  }
  return within;
}
