import type { PluginTheme } from "@getpaseo/plugin";
import { useCallback, useEffect, useRef, useState } from "react";
import { withAlpha } from "../shared/colors";

/** Grace period before a hover ends, so moving between a row and its buttons does not flicker. */
const LEAVE_DELAY_MS = 150;

/**
 * Hover shared by a row and the buttons inside it. On web, entering a nested pressable fires the row's
 * hover-out, so every part reports in and out and the row counts as hovered while any part is.
 */
export function useHoverState(): { hovered: boolean; enter(): void; leave(): void } {
  const [hovered, setHovered] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enter = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHovered(true);
  }, []);
  const leave = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      setHovered(false);
    }, LEAVE_DELAY_MS);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return { hovered, enter, leave };
}

/** Background of a hovered sidebar row: a light wash of the text color, so it reads on any theme. */
export function rowHoverColor(theme: PluginTheme): string {
  const wash = withAlpha(theme.colors.foreground, 0.06);
  return wash === theme.colors.foreground ? theme.colors.surface1 : wash;
}
