import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Platform, View } from "react-native";

/** Touch has no hover, so headings keep their icon there and toggle on press. */
const HAS_HOVER = Platform.OS === "web";

/**
 * A heading's leading icon, which turns into its collapse chevron while the heading is hovered, as in
 * Paseo's sidebar. The chevron takes the icon's place, so it costs the heading no width of its own.
 */
export function HeadingChevron({
  collapsed,
  visible,
  theme,
  size,
  children,
}: {
  collapsed: boolean;
  visible: boolean;
  theme: PluginTheme;
  size: number;
  /** The heading's icon. */
  children: ReactNode;
}) {
  const chevron = HAS_HOVER && visible;
  return (
    <View style={{ minWidth: size, alignItems: "center", justifyContent: "center" }}>
      <View style={{ opacity: chevron ? 0 : 1 }}>{children}</View>
      {chevron ? (
        <View
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, alignItems: "center", justifyContent: "center" }}
        >
          <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} color={theme.colors.foregroundMuted} size={size} />
        </View>
      ) : null}
    </View>
  );
}
