/**
 * Finds an annotation's text again inside a message's rendered text. Pure, so it
 * runs under `node --test`; the DOM layer feeds it text built by `dom/text.ts`.
 */

export interface Anchor {
  /** The selected text as rendered, extracted with the same rules as the haystack. */
  anchorText: string;
  /** Up to CONTEXT characters before and after the selection. */
  prefix: string;
  suffix: string;
  /** Where the selection started when it was made. Breaks ties between repeats. */
  startOffset: number;
}

export const CONTEXT = 32;

export function captureAnchor(text: string, start: number, end: number): Anchor {
  return {
    anchorText: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - CONTEXT), start),
    suffix: text.slice(end, end + CONTEXT),
    startOffset: start,
  };
}

/**
 * How strictly a match held on to its context: 0 matched prefix and suffix,
 * 1 the prefix only, 2 the suffix only, 3 the bare text. Lower is stricter.
 */
export type AnchorTier = 0 | 1 | 2 | 3;

export interface AnchorMatch {
  offset: number;
  tier: AnchorTier;
}

/**
 * The start offset of the anchor in `text`, or -1.
 *
 * Tries the strictest context first. While an answer streams, the text after a
 * selection near the end can still change, so prefix-only comes before
 * suffix-only. The last resort is the bare text closest to the old offset.
 */
export function findAnchor(text: string, anchor: Anchor): number {
  return matchAnchor(text, anchor)?.offset ?? -1;
}

/**
 * `findAnchor` with the tier of the match, so matches in different texts can be
 * compared. The tier names the context that actually matched: an empty prefix
 * or suffix adds nothing, so a match with neither counts as bare.
 */
export function matchAnchor(text: string, anchor: Anchor): AnchorMatch | null {
  const { anchorText, prefix, suffix, startOffset } = anchor;
  if (!anchorText) return null;

  const both = closest(text, prefix + anchorText + suffix, startOffset - prefix.length);
  if (both >= 0) return { offset: both + prefix.length, tier: prefix ? (suffix ? 0 : 1) : suffix ? 2 : 3 };
  if (prefix) {
    const before = closest(text, prefix + anchorText, startOffset - prefix.length);
    if (before >= 0) return { offset: before + prefix.length, tier: 1 };
  }
  if (suffix) {
    const after = closest(text, anchorText + suffix, startOffset);
    if (after >= 0) return { offset: after, tier: 2 };
  }
  const bare = closest(text, anchorText, startOffset);
  return bare >= 0 ? { offset: bare, tier: 3 } : null;
}

/**
 * The best match across several texts in document order (the bodies of one
 * reply that a plugin split up): the strictest tier wins, and a tie goes to the
 * earlier text. With one text this is `matchAnchor`.
 */
export function findBestAnchor(texts: readonly string[], anchor: Anchor): (AnchorMatch & { index: number }) | null {
  let best: (AnchorMatch & { index: number }) | null = null;
  for (let index = 0; index < texts.length && best?.tier !== 0; index += 1) {
    const match = matchAnchor(texts[index]!, anchor);
    if (match && (!best || match.tier < best.tier)) best = { ...match, index };
  }
  return best;
}

function closest(text: string, needle: string, near: number): number {
  let best = -1;
  let bestDistance = Infinity;
  for (let index = text.indexOf(needle); index >= 0; index = text.indexOf(needle, index + 1)) {
    const distance = Math.abs(index - near);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  }
  return best;
}
