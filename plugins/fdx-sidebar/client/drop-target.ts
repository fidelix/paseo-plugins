import type { DropIntent } from "../shared/drag-intent";
import { MAX_HIERARCHY_DEPTH_DEFAULT, type MaxHierarchyDepth } from "../shared/forest";

/** A vertical extent in content coordinates. */
export interface Span {
  y: number;
  height: number;
}

/**
 * Where a drop lands: a new index for a group, subgroup, pinned workspace, or project within its group (or
 * ungrouped); a destination group or subgroup (null: ungrouped) for a project; for a workspace, under another
 * workspace (`nest`, as its last child) or at a spot in the tree (`place`: under `parentKey`, null for the top
 * level, before `beforeKey`, null for last). `y` and `depth` place the indicator.
 */
export type DropTarget =
  | { kind: "position"; index: number }
  | { kind: "group"; groupId: string | null }
  | { kind: "nest"; parentKey: string; y: number; height: number; depth: number; intent?: DropIntent }
  | { kind: "place"; parentKey: string | null; beforeKey: string | null; y: number; depth: number; intent?: DropIntent };

/** A workspace row as displayed in its project, in order, depth first. */
export interface TreeRow {
  readonly key: string;
  readonly parentKey: string | null;
  readonly depth: number;
}

/** Horizontal pointer travel that moves a workspace drop one level in or out. */
const DEPTH_STEP = 16;
/** Share of a row's height, from its top and from its bottom, that drops beside it rather than into it. */
const EDGE_BAND = 0.25;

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
