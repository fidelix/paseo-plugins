import type { WorkspaceRef } from "@getpaseo/plugin/client";

/** A workspace started by an agent in another listed workspace, at its depth below that workspace. */
export interface NestedChild {
  readonly reference: WorkspaceRef;
  readonly depth: number;
}

/** A top-level row of a project and the rows nested under it, depth first, in the list's order. */
export interface NestedRow {
  readonly reference: WorkspaceRef;
  readonly descendants: readonly NestedChild[];
}

/**
 * Moves each workspace under the workspace whose agent started it, when both are in `items`. A workspace
 * whose parent is not listed (archived, pinned, filtered out, or in another project) stays at the top level.
 * `childrenByParent` maps a parent workspace key to its children in display order.
 */
export function nestWorkspaces(
  items: readonly WorkspaceRef[],
  childrenByParent: ReadonlyMap<string, readonly WorkspaceRef[]>,
): NestedRow[] {
  if (childrenByParent.size === 0) return items.map((reference) => ({ reference, descendants: [] }));
  const present = new Set(items.map((reference) => reference.key));
  const nested = new Set<string>();
  for (const [parentKey, children] of childrenByParent) {
    if (!present.has(parentKey)) continue;
    for (const child of children) if (child.key !== parentKey && present.has(child.key)) nested.add(child.key);
  }
  const placed = new Set<string>();
  const collect = (parentKey: string, depth: number, into: NestedChild[]) => {
    for (const child of childrenByParent.get(parentKey) ?? []) {
      if (!present.has(child.key) || placed.has(child.key)) continue;
      placed.add(child.key);
      into.push({ reference: child, depth });
      collect(child.key, depth + 1, into);
    }
  };
  const rows: NestedRow[] = [];
  for (const reference of items) {
    if (nested.has(reference.key) || placed.has(reference.key)) continue;
    placed.add(reference.key);
    const descendants: NestedChild[] = [];
    collect(reference.key, 1, descendants);
    rows.push({ reference, descendants });
  }
  // A parent cycle leaves its members unplaced; list them rather than drop them.
  for (const reference of items) if (!placed.has(reference.key)) rows.push({ reference, descendants: [] });
  return rows;
}
