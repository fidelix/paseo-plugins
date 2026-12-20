/*
 * Text offsets inside one rendered reply. Capture and re-anchoring both use
 * these functions, so an offset taken now means the same thing later.
 *
 * The text is the reply's text nodes joined as they are, which is also what
 * `Range.toString()` returns: a range built from two offsets reads back the
 * same characters `text.slice(start, end)` gives.
 */

import type { ReplyBlock } from "../context";
import { blockOf, headingLevelOf, isCodeBlock } from "./host";

declare const document: any;

const SHOW_TEXT = 4;

export interface TextIndex {
  root: any;
  text: string;
  nodes: Array<{ node: any; start: number; end: number }>;
}

export function indexText(root: any): TextIndex {
  const walker = document.createTreeWalker(root, SHOW_TEXT);
  const nodes: TextIndex["nodes"] = [];
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const value: string = node.nodeValue ?? "";
    if (!value) continue;
    nodes.push({ node, start: text.length, end: text.length + value.length });
    text += value;
  }
  return { root, text, nodes };
}

/** The text offset of a range boundary (`container`, `offset`) inside `root`. */
export function offsetIn(root: any, container: any, offset: number): number {
  const probe = document.createRange();
  probe.setStart(root, 0);
  probe.setEnd(container, offset);
  return String(probe.toString()).length;
}

/** A DOM range over `[start, end)` of the index, or null when out of bounds. */
export function rangeAt(index: TextIndex, start: number, end: number): any | null {
  if (start < 0 || end <= start || end > index.text.length) return null;
  const from = locate(index, start, false);
  const to = locate(index, end, true);
  if (!from || !to) return null;
  const range = document.createRange();
  range.setStart(from.node, from.offset);
  range.setEnd(to.node, to.offset);
  return range;
}

/** The node holding `position`. An end position prefers the earlier node. */
function locate(index: TextIndex, position: number, isEnd: boolean): { node: any; offset: number } | null {
  for (const entry of index.nodes) {
    const inside = isEnd ? position > entry.start && position <= entry.end : position >= entry.start && position < entry.end;
    if (inside) return { node: entry.node, offset: position - entry.start };
  }
  return null;
}

/**
 * Groups an already-indexed reply into block-level runs without altering
 * `indexText`'s concatenation contract. Used once at capture time to build
 * disambiguation context.
 */
export function extractBlocks(index: TextIndex): ReplyBlock[] {
  const blocks: ReplyBlock[] = [];
  let currentEl: any = undefined;
  for (const entry of index.nodes) {
    const el = blockOf(entry.node, index.root);
    const value = index.text.slice(entry.start, entry.end);
    const last = blocks[blocks.length - 1];
    if (last && el === currentEl) {
      last.text += value;
      last.end = entry.end;
    } else {
      currentEl = el;
      blocks.push({
        headingLevel: headingLevelOf(el),
        isCode: isCodeBlock(el),
        text: value,
        start: entry.start,
        end: entry.end,
      });
    }
  }
  return blocks;
}
