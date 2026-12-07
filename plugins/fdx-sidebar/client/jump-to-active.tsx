import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ScrollView, View } from "react-native";

/** Where a tracked row is relative to the viewport; null while it is in view or not measured. */
export type Offscreen = "above" | "below" | null;

/** Cached layout of a tracked row relative to the scroll content and viewport. */
export interface MeasuredRow {
  readonly top: number;
  readonly height: number;
  readonly viewport: number;
}

/**
 * Classifies whether a measured row's vertical center is outside the visible scroll band
 * `[scrollY + topInset, scrollY + viewport]`. `topInset` excludes sticky headers covering the top.
 */
export function computeOffscreen(spot: MeasuredRow | null, scrollY: number, topInset = 0): Offscreen {
  if (!spot) return null;
  const center = spot.top + spot.height / 2;
  if (center < scrollY + topInset) return "above";
  if (center > scrollY + spot.viewport) return "below";
  return null;
}

/** Scroll offset that centers a measured row in the visible viewport below `topInset`. */
export function computeCenteredScrollY(spot: MeasuredRow, topInset = 0): number {
  const visibleHeight = Math.max(0, spot.viewport - topInset);
  return Math.max(0, spot.top - topInset - (visibleHeight - spot.height) / 2);
}

/** On web, reads the ScrollView's live DOM `scrollTop` so measurements never use a stale scroll offset. */
function readScrollTop(scroll: ScrollView | null): number | null {
  if (!scroll) return null;
  const node = (scroll as unknown as { getScrollableNode?: () => { scrollTop?: number } | null }).getScrollableNode?.();
  return typeof node?.scrollTop === "number" ? node.scrollTop : null;
}

/** One row's jump state: its measuring handle, measured position, and scroll action. */
export interface JumpTracker {
  readonly rowRef: RefObject<View | null>;
  readonly offscreen: Offscreen;
  /** Layout of the tracked row, the viewport, or the content changed. */
  remeasure(): void;
  onScroll(y: number): void;
  /** Scrolls to the row now, or once it mounts when `afterExpand` (its parents are being expanded). */
  jump(afterExpand: boolean): void;
}

/**
 * Tracks whether one workspace row is scrolled out of view, and scrolls it into view (centered).
 * Positions come from `measureInWindow` on the shared viewport and the row, cached as a content offset so
 * scrolling only does arithmetic; the cache refreshes on row, viewport, and content size changes.
 */
export function useJumpToRow(
  scrollRef: RefObject<ScrollView | null>,
  viewportRef: RefObject<View | null>,
  rowKey: string | null,
  topInset = 0,
) {
  const rowRef = useRef<View>(null);
  const scrollY = useRef(0);
  const topInsetRef = useRef(topInset);
  topInsetRef.current = topInset;
  /** Tracked row top in content coordinates, its height, and the viewport height; null until measured. */
  const cache = useRef<MeasuredRow | null>(null);
  /** Set by a jump that first expands collapsed parents or switches focus project: scroll once the row mounts. */
  const pending = useRef(false);
  const [offscreen, setOffscreen] = useState<Offscreen>(null);

  const evaluate = useCallback(() => {
    setOffscreen(computeOffscreen(cache.current, scrollY.current, topInsetRef.current));
  }, []);

  const scrollToRow = useCallback(() => {
    const spot = cache.current;
    if (!spot) return;
    scrollRef.current?.scrollTo({ y: computeCenteredScrollY(spot, topInsetRef.current), animated: true });
  }, [scrollRef]);

  const measure = useCallback(() => {
    const viewport = viewportRef.current;
    const row = rowRef.current;
    if (!viewport || !row) {
      cache.current = null;
      evaluate();
      return;
    }
    viewport.measureInWindow((_vx, vy, _vw, vh) => {
      row.measureInWindow((_rx, ry, _rw, rh) => {
        if (vh <= 0 || rh <= 0) return;
        const liveScrollY = readScrollTop(scrollRef.current);
        if (liveScrollY !== null) scrollY.current = liveScrollY;
        cache.current = { top: scrollY.current + ry - vy, height: rh, viewport: vh };
        evaluate();
        if (pending.current) {
          pending.current = false;
          scrollToRow();
        }
      });
    });
  }, [evaluate, scrollRef, scrollToRow, viewportRef]);

  // A new tracked row: drop the old position until its row reports layout.
  useEffect(() => {
    cache.current = null;
    pending.current = false;
    measure();
  }, [rowKey, measure]);

  // Re-evaluate visibility when the sticky header inset changes, without cancelling an in-flight jump.
  useEffect(() => {
    evaluate();
  }, [topInset, evaluate]);

  return useMemo((): JumpTracker => ({
    rowRef,
    offscreen,
    remeasure: measure,
    onScroll(y: number) {
      scrollY.current = y;
      evaluate();
    },
    jump(afterExpand: boolean) {
      pending.current = true;
      if (!afterExpand) measure();
    },
  }), [offscreen, measure, evaluate]);
}
