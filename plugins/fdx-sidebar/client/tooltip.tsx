import type { PluginTheme } from "@getpaseo/plugin";
import { Text, View } from "react-native";

/** Room for the label; the bubble itself only takes the width its text needs. */
const MAX_WIDTH = 240;

/**
 * An instant tooltip above a button, right-aligned to it so it grows into the list rather than past the
 * sidebar's right edge. Render it inside the button while it is hovered.
 */
export function HoverTooltip({ label, offset, theme }: { label: string; offset: number; theme: PluginTheme }) {
  return (
    <View
      pointerEvents="none"
      style={{ position: "absolute", right: 0, bottom: offset, width: MAX_WIDTH, alignItems: "flex-end", zIndex: 10 }}
    >
      <View
        style={{
          paddingHorizontal: 8,
          paddingVertical: 4,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface2,
          shadowColor: "#000",
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.2,
          shadowRadius: 6,
        }}
      >
        <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: 12, lineHeight: 16 }}>
          {label}
        </Text>
      </View>
    </View>
  );
}
