import type { WorkspaceRef } from "@getpaseo/plugin/client";
import type { TreeRow } from "./drop-target";

/** A workspace and the workspaces nested under it. */
export interface RowNode {
  readonly reference: WorkspaceRef;
  readonly children: readonly RowNode[];
}

/** A top-level row's descendants (depth first, with depths) as a tree. */
export function rowTree(row: NestedRow): RowNode {
  const root = { reference: row.reference, children: [] as RowNode[] };
  const stack: { node: typeof root; depth: number }[] = [{ node: root, depth: 0 }];
  for (const child of row.descendants) {
    while (stack.length > 1 && stack[stack.length - 1].depth >= child.depth) stack.pop();
    const node = { reference: child.reference, children: [] as RowNode[] };
    stack[stack.length - 1].node.children.push(node);
    stack.push({ node, depth: child.depth });
  }
  return root;
}

/** A project's rows in display order, each with its parent and depth. */
export function treeRows(rows: readonly NestedRow[]): TreeRow[] {
  const list: TreeRow[] = [];
  for (const row of rows) {
    list.push({ key: row.reference.key, parentKey: null, depth: 0 });
    const parents: string[] = [row.reference.key];
    for (const child of row.descendants) {
      parents.length = child.depth;
      list.push({ key: child.reference.key, parentKey: parents[child.depth - 1] ?? null, depth: child.depth });
      parents.push(child.reference.key);
    }
  }
  return list;
}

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
