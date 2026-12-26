import { applyStoredOrder } from "./pinned-order";

/** Only reorder root slots. Children and pinned families belong to the forest. */
export function orderRoots<T extends { workspace: { key: string; projectKey: string } }>(
  roots: readonly T[],
  ordered: readonly { key: string }[],
  manual: Readonly<Record<string, readonly string[]>>
): readonly T[] {
  const byKey = new Map(roots.map((root) => [root.workspace.key, root]));
  const result: T[] = [];
  const positions = new Map<string, number[]>();
  function append(root: T) {
    const project = root.workspace.projectKey;
    if (manual[project]?.length) {
      const slots = positions.get(project) ?? [];
      slots.push(result.length);
      positions.set(project, slots);
    }
    result.push(root);
  }
  for (const ref of ordered) {
    const root = byKey.get(ref.key);
    if (root) {
      append(root);
      byKey.delete(ref.key);
    }
  }
  for (const root of byKey.values()) append(root);
  for (const [project, slots] of positions) {
    const sorted = applyStoredOrder(
      slots.map((slot) => result[slot]!),
      manual[project]!,
      (root) => root.workspace.key
    );
    slots.forEach((slot, index) => {
      result[slot] = sorted[index]!;
    });
  }
  return result;
}
