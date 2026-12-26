import { useRef, useCallback } from "react";
import type { View } from "react-native";
import type { RowField, DisplaySettings } from "../shared/display-settings";
import type { InsertAt } from "../shared/row-order";
import { clientRect, setDraggingCursor, swallowNextClick, watchMouseDrag } from "./web";

type Line = "line2" | "line3";
type Destination = { line: Line; into?: InsertAt };
type Drag = { source: View; anchor?: View; target?: Destination };
type Drop = (field: RowField, line: Line, into?: InsertAt) => void;

export function usePreviewDrag(settings: DisplaySettings, drop: Drop) {
  const live = useRef({ settings, drop });
  live.current = { settings, drop };
  // Keep pointer updates out of the preview tree. Each subscriber selects only its own visual state.
  const listeners = useRef(new Set<() => void>());
  const subscribe = useCallback((notify: () => void) => {
    listeners.current.add(notify);
    return () => {
      listeners.current.delete(notify);
    };
  }, []);
  const targets = useRef(new Map<View, RowField | Line>());
  const drag = useRef<Drag | null>(null);

  const move = useCallback((source: View, field: RowField, x: number, y: number) => {
    let anchor: View | undefined;
    let target: Destination | undefined;
    let distance = Infinity;
    for (const [node, key] of targets.current) {
      const rect = clientRect(node);
      if (!rect || y < rect.top - 3 || y > rect.bottom + 3) continue;
      const gap = Math.max(rect.left - x, x - rect.right, 0);
      if (gap > 10 || gap >= distance) continue;
      distance = gap;
      anchor = node;
      if (key === "line2" || key === "line3") {
        target = { line: key };
      } else {
        const line = live.current.settings.fields[key];
        target =
          line === "hidden" || key === field
            ? undefined
            : { line, into: { anchor: key, side: x < (rect.left + rect.right) / 2 ? "before" : "after" } };
      }
    }
    const previous = drag.current;
    if (
      previous?.source === source &&
      previous.anchor === anchor &&
      previous.target?.line === target?.line &&
      previous.target?.into?.anchor === target?.into?.anchor &&
      previous.target?.into?.side === target?.into?.side
    )
      return;
    drag.current = { source, anchor, target };
    listeners.current.forEach((notify) => notify());
  }, []);
  const bind = useCallback(
    (node: View, field: RowField, hidden: boolean) => {
      if (!hidden) targets.current.set(node, field);
      let x = 0,
        y = 0;
      let disposed = false;
      let frame: number | undefined;
      let lastX = 0,
        lastY = 0;
      const flush = () => {
        frame = undefined;
        move(node, field, lastX, lastY);
      };
      const cleanup = watchMouseDrag(node, 5, {
        press() {},
        start(top, left) {
          if (disposed) return;
          x = left;
          y = top;
          setDraggingCursor(true);
        },
        move(dx, dy) {
          if (disposed) return;
          lastX = x + dx;
          lastY = y + dy;
          if (frame === undefined) frame = requestAnimationFrame(flush);
        },
        end(commit) {
          if (disposed) return;
          if (frame !== undefined) {
            cancelAnimationFrame(frame);
            if (commit) flush();
            frame = undefined;
          }
          setDraggingCursor(false);
          swallowNextClick();
          const target = drag.current?.target;
          drag.current = null;
          listeners.current.forEach((notify) => notify());
          if (commit && target) live.current.drop(field, target.line, target.into);
        },
      });
      return () => {
        disposed = true;
        if (frame !== undefined) cancelAnimationFrame(frame);
        if (drag.current?.source === node || frame !== undefined) {
          setDraggingCursor(false);
          drag.current = null;
          listeners.current.forEach((notify) => notify());
        }
        targets.current.delete(node);
        cleanup();
      };
    },
    [move],
  );
  const lane = (line: Line) => (node: View | null) => {
    for (const [view, key] of targets.current) if (key === line) targets.current.delete(view);
    if (node) targets.current.set(node, line);
  };
  return { drag, subscribe, bind, lane };
}
