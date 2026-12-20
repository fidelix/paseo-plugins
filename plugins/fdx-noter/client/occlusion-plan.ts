/**
 * Whether something the app draws over the chat (a popover, the command
 * palette, a dialog, the attachment lightbox, a drawer) covers a number badge.
 * Pure, so it runs under `node --test`; the DOM side reads
 * `document.elementsFromPoint` and computed styles and hands them in here.
 */

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The point to test: the badge's centre, kept 1px inside the chat's scroller. */
export function probePoint(x: number, y: number, size: number, bounds: Box): { x: number; y: number } {
  return {
    x: clamp(x + size / 2, bounds.left + 1, bounds.right - 1),
    y: clamp(y + size / 2, bounds.top + 1, bounds.bottom - 1),
  };
}

export interface StackTests<T> {
  /** The plugin's own layers (badge overlay, comment card, preview, toast). */
  own: (element: T) => boolean;
  /** The chat's scroller or anything inside it. */
  inChat: (element: T) => boolean;
  /** An ancestor of the chat's scroller: the pane, `#root`, `body`, `html`. */
  behindChat: (element: T) => boolean;
  /** Shows nothing at the point (a transparent popover backdrop or wrapper). */
  passThrough: (element: T) => boolean;
}

/**
 * Walks the hit-test stack top down. The plugin's own layers are skipped.
 * Reaching the chat, or anything the chat sits on, means nothing covered the
 * badge on the way down; chat entries are never tested for paint, since an
 * empty spot at a line's end shows only transparent chat boxes. Any other
 * entry lies over the chat: it covers the badge unless it paints nothing.
 */
export function coveredAt<T>(stack: readonly T[], tests: StackTests<T>): boolean {
  for (const element of stack) {
    if (tests.own(element)) continue;
    if (tests.inChat(element)) return false;
    if (tests.behindChat(element)) return false;
    if (tests.passThrough(element)) continue;
    return true;
  }
  return false;
}

export interface PaintStyle {
  backgroundColor: string;
  backgroundImage: string;
  backdropFilter?: string;
  boxShadow: string;
  opacity: string;
  borderTopWidth: string;
  borderRightWidth: string;
  borderBottomWidth: string;
  borderLeftWidth: string;
}

/**
 * True for a box that shows nothing at the tested point: a popover's
 * full-window backdrop or wrapper. Such boxes catch clicks to close the
 * popover but leave the chat in sight, so a badge under them stays.
 * `ownText` is text directly in the element; `replaced` is an image, media,
 * form field or SVG, which paints whatever its style says.
 */
export function paintsNothing(style: PaintStyle, ownText: boolean, replaced: boolean): boolean {
  if (Number.parseFloat(style.opacity) === 0) return true;
  if (ownText || replaced) return false;
  if (!isTransparent(style.backgroundColor)) return false;
  if (style.backgroundImage && style.backgroundImage !== "none") return false;
  if (style.backdropFilter && style.backdropFilter !== "none") return false;
  if (style.boxShadow && style.boxShadow !== "none") return false;
  const borders = [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth];
  return borders.every((width) => !(Number.parseFloat(width) > 0));
}

/** A computed color with no alpha: `transparent`, `rgba(…, 0)` or `rgb(… / 0)`. */
export function isTransparent(color: string): boolean {
  const value = color.trim().toLowerCase();
  if (!value || value === "transparent") return true;
  const match = /^rgba?\((.*)\)$/.exec(value);
  if (!match) return false;
  const parts = match[1]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 4) return false;
  const alpha = parts[3]!;
  const number = Number.parseFloat(alpha);
  return Number.isFinite(number) && (alpha.endsWith("%") ? number / 100 : number) === 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}
