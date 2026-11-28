import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Platform, View } from "react-native";

/** Touch has no hover, so chevrons always show there. */
const HAS_HOVER = Platform.OS === "web";

/**
 * A heading's collapse chevron. As in Paseo's sidebar, it shows only while its heading is hovered;
 * hidden, it keeps its space so the heading does not shift.
 */
export function HeadingChevron({
  collapsed,
  visible,
  theme,
  size,
}: {
  collapsed: boolean;
  visible: boolean;
  theme: PluginTheme;
  size: number;
}) {
  return (
    <View style={{ opacity: !HAS_HOVER || visible ? 1 : 0 }}>
      <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} color={theme.colors.foregroundMuted} size={size} />
    </View>
  );
}
