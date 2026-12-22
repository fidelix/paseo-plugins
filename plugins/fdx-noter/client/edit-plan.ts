/**
 * Pure decision logic for editing an annotation's comment and rewriting
 * composer attachments in order. No DOM here, so it runs under `node --test`.
 */

export type EditDecision = { kind: "unchanged" } | { kind: "save"; comment: string };
export type SubmitTone = "solid" | "muted";

export interface RewritePlan<Item> {
  removeIds: string[];
  addItems: Item[];
}

export function normalizeComment(value: string): string {
  return value
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .trim();
}

export function isCommentDirty(original: string, draft: string): boolean {
  return normalizeComment(draft) !== normalizeComment(original);
}

export function decideEdit(original: string, draft: string): EditDecision {
  const comment = normalizeComment(draft);
  if (comment === normalizeComment(original)) return { kind: "unchanged" };
  return { kind: "save", comment };
}

/**
 * Visual tone of the submit button. In edit mode an empty input shows a muted
 * button, while still allowing submission to clear an existing comment.
 */
export function submitButtonTone(mode: "card" | "edit", draft: string): SubmitTone {
  if (mode === "edit" && normalizeComment(draft) === "") return "muted";
  return "solid";
}

/**
 * Plans the remove-then-readd sequence needed to replace one attachment's text
 * while preserving the relative order of this plugin's chips. Returns null when
 * the target chip is no longer present in the composer.
 */
export function planRewrite<Item extends { id: string; text: string }>(
  items: readonly Item[],
  targetId: string,
  nextText: string,
): RewritePlan<Item> | null {
  const index = items.findIndex((item) => item.id === targetId);
  if (index < 0) return null;
  const tail = items.slice(index);
  return {
    removeIds: tail.map((item) => item.id),
    addItems: tail.map((item, offset) => (offset === 0 ? { ...item, text: nextText } : { ...item })),
  };
}

export interface RestorePlan<Item> extends RewritePlan<Item> {
  /** True when the chip goes back to its old place, false when it is appended. */
  inPlace: boolean;
}

/**
 * Plans putting a deleted chip back, for Undo. `before` is this plugin's chip
 * order right before the delete. When the chips the user kept are still in that
 * order (new chips may follow them), the chip goes back to its old place with
 * the same tail re-attach as `planRewrite`. When they changed in between, it is
 * appended instead. Returns null when the chip is already back.
 */
export function planRestore<Item extends { id: string }>(
  items: readonly Item[],
  before: readonly string[],
  restored: Item,
): RestorePlan<Item> | null {
  if (items.some((item) => item.id === restored.id)) return null;
  const position = before.indexOf(restored.id);
  const kept = before.filter((id) => id !== restored.id);
  const unchanged = position >= 0 && kept.every((id, index) => items[index]?.id === id);
  if (!unchanged) return { removeIds: [], addItems: [{ ...restored }], inPlace: false };
  const tail = items.slice(position);
  return {
    removeIds: tail.map((item) => item.id),
    addItems: [{ ...restored }, ...tail.map((item) => ({ ...item }))],
    inPlace: true,
  };
}

/**
 * The plan with every chip it adds pointing at `url`. A chip attached by an
 * earlier release still carries its old URL; re-attaching it is the chance to
 * move it to the current one (ADR-016).
 */
export function withChipUrl<Item extends { url: string }, Plan extends RewritePlan<Item>>(plan: Plan, url: string): Plan {
  return { ...plan, addItems: plan.addItems.map((item) => ({ ...item, url })) };
}
