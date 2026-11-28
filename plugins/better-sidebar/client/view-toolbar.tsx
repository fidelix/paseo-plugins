import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Animated, Pressable, View } from "react-native";
import { HoverTooltip } from "./tooltip";
import { usePointerNear } from "./web";

export interface ToolbarAction {
  readonly id: string;
  /** A Lucide icon name, or a drawn icon given its color. */
  readonly icon: string | ((color: string) => ReactNode);
  readonly label: string;
  /** A toggle that is on (for example, the search bar shown). */
  readonly active?: boolean;
  onPress(): void;
}

const BUTTON_SIZE = 26;
/** How close the pointer comes before the toolbar shows. */
const NEAR_RADIUS = 72;
/** Barely there until the pointer is near, so it can still be found. */
const RESTING_OPACITY = 0.06;

function ToolbarButton({ action, theme }: { action: ToolbarAction; theme: PluginTheme }) {
  const [hovered, setHovered] = useState(false);
  const color = hovered || action.active ? theme.colors.foreground : theme.colors.foregroundMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityState={action.active === undefined ? undefined : { selected: action.active }}
      onPress={action.onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        width: BUTTON_SIZE,
        height: BUTTON_SIZE,
        borderRadius: 6,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed || hovered || action.active ? theme.colors.surface2 : "transparent",
      })}
    >
      {typeof action.icon === "string" ? <Icon name={action.icon} color={color} size={14} /> : action.icon(color)}
      {hovered ? <HoverTooltip label={action.label} offset={BUTTON_SIZE + 10} theme={theme} /> : null}
    </Pressable>
  );
}

/**
 * View controls floating over the bottom right of the list. They take no space and stay nearly invisible
 * until the pointer comes close; touch, with no pointer, always shows them.
 */
export function ViewToolbar({
  actions,
  theme,
  rightInset = 0,
}: {
  actions: readonly ToolbarAction[];
  theme: PluginTheme;
  /** The list's scrollbar gutter, so the toolbar never covers the scrollbar. */
  rightInset?: number;
}) {
  const ref = useRef<View>(null);
  const near = usePointerNear(ref, NEAR_RADIUS);
  const opacity = useRef(new Animated.Value(near ? 1 : RESTING_OPACITY)).current;
  useEffect(() => {
    Animated.timing(opacity, { toValue: near ? 1 : RESTING_OPACITY, duration: near ? 120 : 260, useNativeDriver: false }).start();
  }, [near, opacity]);
  if (actions.length === 0) return null;
  return (
    <Animated.View
      ref={ref}
      style={{
        position: "absolute",
        right: 8 + rightInset,
        bottom: 8,
        zIndex: 2,
        opacity,
        flexDirection: "row",
        alignItems: "center",
        gap: 2,
        padding: 3,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.2,
        shadowRadius: 8,
      }}
    >
      {actions.map((action) => (
        <ToolbarButton key={action.id} action={action} theme={theme} />
      ))}
    </Animated.View>
  );
}

/** Space under the list's last row, so the toolbar never hides it once scrolled to the end. */
export const TOOLBAR_CLEARANCE = BUTTON_SIZE + 6 + 16;
