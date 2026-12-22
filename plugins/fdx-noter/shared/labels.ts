import { z } from "zod";

/**
 * Quick labels: one press tags a note with an emoji, a short text and an
 * optional instruction for the agent. The first two sit in the note field as
 * thumbs up and thumbs down; Alt+1…Alt+0 apply the first ten.
 */

export const labelSchema = z.object({
  emoji: z.string().min(1).max(16),
  text: z.string().min(1).max(60),
  tip: z.string().max(400).optional(),
});

export type NoteLabel = z.infer<typeof labelSchema>;

export const MAX_LABELS = 10;

export const DEFAULT_LABELS: NoteLabel[] = [
  { emoji: "👍", text: "Looks good" },
  { emoji: "👎", text: "Not this", tip: "Do not do this. Drop it, or propose another way and say why." },
  { emoji: "❓", text: "Clarify this" },
  {
    emoji: "🔍",
    text: "Verify this",
    tip: "This looks like an assumption. Verify it against the actual code before relying on it.",
  },
  {
    emoji: "🔬",
    text: "Give me an example",
    tip: "This is too abstract. Show a concrete before/after, a sample input and output, or a scenario.",
  },
  {
    emoji: "🧬",
    text: "Match existing patterns",
    tip: "Search the codebase for patterns or utilities that already solve this and reuse them.",
  },
  {
    emoji: "🔄",
    text: "Consider alternatives",
    tip: "Propose 2-3 alternative approaches with trade-offs grounded in this codebase.",
  },
  { emoji: "🚫", text: "Out of scope", tip: "This is not part of the current task. Leave it out." },
  { emoji: "🧪", text: "Needs tests" },
];

/** How a label colors its highlight, badge and row. */
export type LabelTone = "up" | "down" | "label";

export function toneOf(label: NoteLabel | null | undefined): LabelTone | null {
  if (!label) return null;
  if (label.emoji.startsWith("👍")) return "up";
  if (label.emoji.startsWith("👎")) return "down";
  return "label";
}

/** The Alt digit for the label at `index`: "1".."9", then "0" for the tenth. */
export function labelDigit(index: number): string | null {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_LABELS) return null;
  return index === 9 ? "0" : String(index + 1);
}

export function labelIndexForDigit(digit: string): number | null {
  if (!/^[0-9]$/.test(digit)) return null;
  return digit === "0" ? 9 : Number(digit) - 1;
}

export function sameLabel(a: NoteLabel | null | undefined, b: NoteLabel | null | undefined): boolean {
  return (a?.emoji ?? null) === (b?.emoji ?? null) && (a?.text ?? null) === (b?.text ?? null);
}

export type LabelDraft = { emoji: string; text: string; tip: string };

/** The editor's rows as labels, trimmed, or the rows that cannot be saved yet. */
export function labelsFromDrafts(drafts: readonly LabelDraft[]): { labels: NoteLabel[] } | { invalid: number[] } {
  const labels: NoteLabel[] = [];
  const invalid: number[] = [];
  drafts.forEach((draft, index) => {
    const tip = draft.tip.trim();
    const parsed = labelSchema.safeParse({ emoji: draft.emoji.trim(), text: draft.text.trim(), ...(tip ? { tip } : {}) });
    if (parsed.success) labels.push(parsed.data);
    else invalid.push(index);
  });
  if (invalid.length || labels.length === 0 || labels.length > MAX_LABELS) return { invalid };
  return { labels };
}

export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (to < 0 || to >= items.length || from === to) return [...items];
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}
