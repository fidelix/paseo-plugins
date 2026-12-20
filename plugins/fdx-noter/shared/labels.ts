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

/**
 * The labels as editable text, one per line: `emoji text | instruction`.
 * `parseLabels` reads it back and reports the first bad line.
 */
export function formatLabels(labels: readonly NoteLabel[]): string {
  return labels.map((label) => `${label.emoji} ${label.text}${label.tip ? ` | ${label.tip}` : ""}`).join("\n");
}

export function parseLabels(text: string): { labels: NoteLabel[] } | { error: string; line: number } {
  const labels: NoteLabel[] = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index]!.trim();
    if (!raw) continue;
    const bar = raw.indexOf("|");
    const head = (bar < 0 ? raw : raw.slice(0, bar)).trim();
    const tip = bar < 0 ? "" : raw.slice(bar + 1).trim();
    const space = head.search(/\s/);
    if (space < 0) return { error: "Write an emoji, a space, then the label text.", line: index + 1 };
    const parsed = labelSchema.safeParse({
      emoji: head.slice(0, space),
      text: head.slice(space + 1).trim(),
      ...(tip ? { tip } : {}),
    });
    if (!parsed.success) return { error: "The label text or instruction is empty or too long.", line: index + 1 };
    labels.push(parsed.data);
  }
  if (labels.length === 0) return { error: "Add at least one label.", line: 1 };
  if (labels.length > MAX_LABELS) return { error: `Keep it to ${MAX_LABELS} labels.`, line: MAX_LABELS + 1 };
  return { labels };
}
