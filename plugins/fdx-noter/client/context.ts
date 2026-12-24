import type { QuoteContext } from "../shared/format";

/**
 * Computes content-based disambiguation context for an annotation so agents can
 * locate repeated or short quotes in an earlier reply. Pure, so it runs under
 * `node --test`; the DOM layer feeds it blocks extracted from `dom/text.ts`.
 */

export interface ReplyBlock {
  /** Heading level 1..6 when this block is a heading, otherwise null. */
  headingLevel: number | null;
  /** True when this block is a fenced code block (pre). */
  isCode: boolean;
  /** Rendered text of this block, matching its slice of `index.text`. */
  text: string;
  /** Character range in `index.text` covered by this block. */
  start: number;
  end: number;
}

export const SHORT_QUOTE_MAX = 40;
export const BEFORE_BUDGET = 70;
export const AFTER_BUDGET = 80;
const MAX_SECTION_DEPTH = 2;
const MAX_HEADING_CHARS = 50;
const MAX_SECTION_CHARS = 120;
const WORD_SNAP = 15;

export function countOccurrences(
  fullText: string,
  anchorText: string,
  from: number,
): { index: number; total: number } | null {
  if (!anchorText) return null;
  const offsets: number[] = [];
  for (let pos = fullText.indexOf(anchorText); pos >= 0; pos = fullText.indexOf(anchorText, pos + 1)) {
    offsets.push(pos);
  }
  if (offsets.length < 2) return null;
  let best = 0;
  let bestDistance = Infinity;
  for (let i = 0; i < offsets.length; i += 1) {
    const distance = Math.abs(offsets[i]! - from);
    if (distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  }
  return { index: best + 1, total: offsets.length };
}

export function shouldIncludeContext(
  anchorText: string,
  match: { index: number; total: number } | null,
): boolean {
  if (match && match.total >= 2) return true;
  if (anchorText.includes("\n")) return false;
  const compact = collapse(anchorText);
  return compact.length > 0 && Array.from(compact).length < SHORT_QUOTE_MAX;
}

export function buildQuoteContext(
  blocks: readonly ReplyBlock[],
  fullText: string,
  from: number,
  to: number,
): QuoteContext | null {
  if (from < 0 || to <= from || to > fullText.length) return null;
  const anchorText = fullText.slice(from, to);
  const match = countOccurrences(fullText, anchorText, from);
  if (!shouldIncludeContext(anchorText, match)) return null;

  const firstIdx = blocks.findIndex((block) => block.end > from);
  if (firstIdx < 0) {
    return match ? { section: null, before: "", after: "", match } : null;
  }
  let lastIdx = firstIdx;
  for (let i = firstIdx; i < blocks.length; i += 1) {
    if (blocks[i]!.start < to) lastIdx = i;
    else break;
  }

  const section = findSectionPath(blocks, firstIdx);
  const before = collectBefore(blocks, firstIdx, from);
  const after = collectAfter(blocks, lastIdx, to);
  if (!section && !before && !after && !match) return null;
  return { section, before, after, match };
}

/** Names the part of a plugin row the quote came from. Even a long quote needs it: the reply text may not hold it. */
export function withSection(context: QuoteContext | null, section: string | null): QuoteContext | null {
  if (!section) return context;
  return { ...(context ?? { before: "", after: "", match: null }), section: clipEnd(collapse(section), MAX_SECTION_CHARS) };
}

function findSectionPath(blocks: readonly ReplyBlock[], startBlockIndex: number): string | null {
  const stack: Array<{ level: number; text: string }> = [];
  for (let i = 0; i < startBlockIndex; i += 1) {
    const block = blocks[i]!;
    if (block.headingLevel === null) continue;
    const text = collapse(block.text);
    if (!text) continue;
    while (stack.length > 0 && stack[stack.length - 1]!.level >= block.headingLevel) stack.pop();
    stack.push({ level: block.headingLevel, text });
  }
  const startBlock = blocks[startBlockIndex];
  if (startBlock && startBlock.headingLevel !== null) {
    while (stack.length > 0 && stack[stack.length - 1]!.level >= startBlock.headingLevel) stack.pop();
  }
  if (stack.length === 0) return null;
  return stack
    .slice(-MAX_SECTION_DEPTH)
    .map((item) => clipEnd(item.text, MAX_HEADING_CHARS))
    .join(" > ");
}

function collectBefore(blocks: readonly ReplyBlock[], firstIdx: number, from: number): string {
  const parts: string[] = [];
  let remaining = BEFORE_BUDGET;
  const first = blocks[firstIdx];
  if (first) {
    const inline = collapse(first.text.slice(0, Math.max(0, from - first.start)));
    if (inline) {
      parts.unshift(inline);
      remaining -= Array.from(inline).length;
    }
    if (first.headingLevel !== null) return clipTail(parts.join(" "), BEFORE_BUDGET);
  }
  for (let i = firstIdx - 1; i >= 0 && remaining > 0; i -= 1) {
    const block = blocks[i]!;
    if (block.headingLevel !== null) break;
    const text = collapse(block.text);
    if (!text) continue;
    parts.unshift(text);
    remaining -= Array.from(text).length + 1;
  }
  return clipTail(parts.join(" "), BEFORE_BUDGET);
}

function collectAfter(blocks: readonly ReplyBlock[], lastIdx: number, to: number): string {
  const parts: string[] = [];
  let remaining = AFTER_BUDGET;
  const last = blocks[lastIdx];
  if (last) {
    const inline = collapse(last.text.slice(Math.max(0, to - last.start)));
    if (inline) {
      parts.push(inline);
      remaining -= Array.from(inline).length;
    }
  }
  const stopAtLevel = last?.headingLevel ?? null;
  for (let i = lastIdx + 1; i < blocks.length && remaining > 0; i += 1) {
    const block = blocks[i]!;
    if (block.headingLevel !== null && (stopAtLevel === null || block.headingLevel <= stopAtLevel)) break;
    const text = collapse(block.text);
    if (!text) continue;
    parts.push(text);
    remaining -= Array.from(text).length + 1;
  }
  return clipHead(parts.join(" "), AFTER_BUDGET);
}

function collapse(text: string): string {
  return text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function clipEnd(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
}

function clipTail(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  let slice = chars.slice(chars.length - max);
  const space = slice.indexOf(" ");
  if (space > 0 && space <= WORD_SNAP && slice.length - space > 10) {
    slice = slice.slice(space + 1);
  }
  return `…${slice.join("").trimStart()}`;
}

function clipHead(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  let slice = chars.slice(0, max);
  const space = slice.lastIndexOf(" ");
  if (space >= max - WORD_SNAP && space > 10) {
    slice = slice.slice(0, space);
  }
  return `${slice.join("").trimEnd()}…`;
}
