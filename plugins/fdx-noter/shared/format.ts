/**
 * Text shaping for annotations. Pure functions with no DOM or React Native, so
 * the app and the daemon bundles can both import them.
 *
 * The text an agent receives is fixed English markup whatever the app language
 * is: one shape is easier for every model to read than nine.
 */

import type { NoteLabel } from "./labels.ts";

export interface QuoteContext {
  /** Nearest heading path above the selection (e.g. "Findings > Finding 1"), or null. */
  section: string | null;
  /** Short plain-text snippet before the selection (block boundaries preserved). */
  before: string;
  /** Short plain-text snippet after the selection (block boundaries preserved). */
  after: string;
  /** Present when the selected text appears more than once in the same reply. */
  match: { index: number; total: number } | null;
}

export interface AnnotationText {
  /** Null for chips the attachment picker added: the daemon cannot know the next number. */
  number: number | null;
  /** Markdown when the host could serialize the selection, rendered text otherwise. */
  quote: string;
  /** Set when the whole selection sits inside one code block, code span or tool output. */
  code: { language: string | null } | null;
  comment: string;
  /** Disambiguation context, present when the quote repeats or is short. */
  context?: QuoteContext | null;
  /** A quick label: shown on the header line, its tip as an instruction. */
  label?: NoteLabel | null;
  /** Absolute paths of images pasted into the note. */
  images?: readonly string[];
}

/**
 * The complete text sent to the agent for one note chip. `Comment:` stays the
 * last section: an edit rewrites everything after it.
 */
export function formatForAgent(annotation: AnnotationText): string {
  const lines = [noteHeader(annotation.number, annotation.label), formatQuote(annotation.quote, annotation.code)];
  if (annotation.context) {
    lines.push(...formatContextLines(annotation.context, annotation.quote));
  }
  const tip = collapseInline(annotation.label?.tip ?? "");
  if (tip) lines.push(`Instruction: ${tip}`);
  for (const image of annotation.images ?? []) lines.push(`Image: ${image}`);
  const comment = normalize(annotation.comment).trim();
  if (comment) {
    lines.push(comment.includes("\n") ? `Comment:\n${comment}` : `Comment: ${comment}`);
  }
  return lines.join("\n");
}

export function noteHeader(number: number | null, label?: NoteLabel | null): string {
  const head = number === null ? "[Note]" : `[Note ${number}]`;
  return label ? `${head} ${label.emoji} ${collapseInline(label.text)}` : head;
}

/** Matches a header line `noteHeader` writes. */
export const NOTE_HEADER = /^\[Note(?: \d+)?\](?: .*)?$/;

function formatContextLines(context: QuoteContext, quote: string): string[] {
  const lines: string[] = [];
  const section = collapseInline(context.section ?? "");
  if (section) lines.push(`Section: ${section}`);
  const before = collapseInline(context.before);
  const after = collapseInline(context.after);
  const match = context.match && context.match.total > 1 ? context.match : null;
  if (before || after) {
    const marker = clipInline(plainText(quote) || quote, 60);
    const snippet = [before, `⟦${marker}⟧`, after].filter(Boolean).join(" ");
    const label = match ? `Context (match ${match.index} of ${match.total} in that reply):` : "Context:";
    lines.push(`${label} ${snippet}`);
  } else if (match) {
    lines.push(`Context: match ${match.index} of ${match.total} in that reply`);
  }
  return lines;
}

function collapseInline(text: string): string {
  return normalize(text).replace(/\s+/g, " ").trim();
}

function clipInline(text: string, max: number): string {
  const line = collapseInline(text);
  const chars = Array.from(line);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : line;
}

/**
 * The quoted part. Multi-line code keeps a fence, because `>` in front of every
 * line makes code unreadable; a single line of code stays a quoted code span.
 */
export function formatQuote(quote: string, code: { language: string | null } | null): string {
  const text = code ? normalize(quote) : normalize(quote).trim();
  if (code && text.includes("\n")) {
    const fence = "`".repeat(Math.max(3, longestRun(text, "`") + 1));
    return `${fence}${code.language ?? ""}\n${text}\n${fence}`;
  }
  const body = code ? codeSpan(text) : text;
  return body
    .split("\n")
    .map((line) => (line.trim() ? `> ${line}` : ">"))
    .join("\n");
}

/** Markdown reduced to its words, for a one-line label. */
export function plainText(markdown: string): string {
  return normalize(markdown)
    .replace(/^\s*(`{3,}|~{3,}).*$/gm, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
    .replace(/`+([^`]+)`+/g, "$1");
}

/** The chip title: the start of the quote on one line. */
export function chipTitle(quote: string, max = 40): string {
  const line = normalize(quote).replace(/\s+/g, " ").trim();
  const chars = Array.from(line);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : line;
}

function codeSpan(text: string): string {
  const ticks = "`".repeat(longestRun(text, "`") + 1);
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : "";
  return `${ticks}${pad}${text}${pad}${ticks}`;
}

function longestRun(text: string, char: string): number {
  let longest = 0;
  let current = 0;
  for (const c of text) {
    current = c === char ? current + 1 : 0;
    if (current > longest) longest = current;
  }
  return longest;
}

export function normalize(text: string): string {
  return text
    .replace(/ /g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+$/gm, "")
    .replace(/^\n+|\n+$/g, "");
}
