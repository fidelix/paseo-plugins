import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import type { DensityMetrics } from "../shared/display-settings";
import type { DescendantStatusCounts, ForestUrgency } from "../shared/forest";
import { useT } from "./i18n";
import { STATUS_SLOT_SIZE, indicatorColor } from "./status-indicator";

const DOT_GAP = 6;

function StatusCountPip({
  count,
  color,
  fontSize,
}: {
  count: number;
  color: string;
  fontSize: number;
}) {
  if (count <= 0) return null;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
      <View
        style={{
          width: 5,
          height: 5,
          borderRadius: 2.5,
          backgroundColor: color,
        }}
      />
      <Text style={{ color, fontSize, lineHeight: fontSize + 3, fontWeight: "500" }}>
        {count}
      </Text>
    </View>
  );
}

/**
 * The `"› N children · 1 running"` summary at the end of a parent's last line: quiet text, no box. Only states that
 * want a look (waiting, failed, running) are counted; finished children are not. Pressing it expands or collapses the
 * child workspaces.
 */
export const ChildrenSummaryChip = memo(function ChildrenSummaryChip({
  parentName,
  descendantCount,
  counts,
  collapsed,
  onToggle,
  theme,
  metrics,
}: {
  parentName: string;
  descendantCount: number;
  counts: DescendantStatusCounts;
  collapsed: boolean;
  onToggle: () => void;
  theme: PluginTheme;
  metrics: DensityMetrics;
}) {
  const t = useT();
  if (descendantCount <= 0) return null;
  const fontSize = metrics.secondaryFontSize;
  const lineHeight = metrics.secondaryLineHeight;
  const a11yLabel = t(collapsed ? "hierarchy.expandChildren" : "hierarchy.collapseChildren", {
    count: descendantCount,
    name: parentName,
  });
  const states = [
    { count: counts.needsInput, color: indicatorColor(theme, "needs_input"), text: t("hierarchy.waiting", { count: counts.needsInput }) },
    { count: counts.failed, color: indicatorColor(theme, "failed"), text: t("hierarchy.failed", { count: counts.failed }) },
    { count: counts.running, color: indicatorColor(theme, "running"), text: t("hierarchy.running", { count: counts.running }) },
  ].filter((state) => state.count > 0);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      accessibilityState={{ expanded: !collapsed }}
      onPress={(event) => {
        (event as { stopPropagation?: () => void }).stopPropagation?.();
        onToggle();
      }}
      hitSlop={4}
      style={{ flexDirection: "row", alignItems: "center", flexShrink: 0 }}
    >
      {({ hovered }: { pressed: boolean; hovered?: boolean }) => {
        const muted = hovered ? theme.colors.foreground : theme.colors.foregroundMuted;
        return (
          <>
            <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} size={fontSize - 2} color={muted} />
            <Text numberOfLines={1} style={{ color: muted, fontSize, lineHeight, marginLeft: 3 }}>
              {t("hierarchy.childrenCount", { count: descendantCount })}
              {states.map((state) => (
                <Text key={state.color}>
                  <Text style={{ color: muted }}>{" · "}</Text>
                  <Text style={{ color: state.color }}>{state.text}</Text>
                </Text>
              ))}
            </Text>
          </>
        );
      }}
    </Pressable>
  );
});

/**
 * Compact inline child rollup pill shown on line 1 whenever `showChildrenChip` is OFF
 * (or when children are collapsed and carry urgent activity), ensuring a parent with running,
 * failed, or blocked children never looks idle and can always toggle its collapsed children.
 */
export const InlineFamilyRollup = memo(function InlineFamilyRollup({
  parentName,
  descendantCount,
  familyUrgent,
  ownQuiet,
  collapsed,
  showCount,
  onToggle,
  theme,
  fontSize,
}: {
  parentName: string;
  descendantCount: number;
  familyUrgent: ForestUrgency;
  /** True when the parent itself is idle/done so descendant activity should stand out. */
  ownQuiet: boolean;
  collapsed: boolean;
  showCount: boolean;
  onToggle: () => void;
  theme: PluginTheme;
  fontSize: number;
}) {
  const t = useT();
  if (descendantCount <= 0) return null;
  const hasUrgentChild = familyUrgent !== "idle";
  if (!showCount && !(ownQuiet && hasUrgentChild)) return null;

  const dotColor = hasUrgentChild
    ? indicatorColor(theme, familyUrgent)
    : theme.colors.foregroundMuted;
  const a11yLabel = t(collapsed ? "hierarchy.expandChildren" : "hierarchy.collapseChildren", {
    count: descendantCount,
    name: parentName,
  });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      accessibilityState={{ expanded: !collapsed }}
      onPress={(event) => {
        (event as { stopPropagation?: () => void }).stopPropagation?.();
        onToggle();
      }}
      hitSlop={4}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 3,
        paddingHorizontal: 4,
        paddingVertical: 1,
        borderRadius: 4,
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
        flexShrink: 0,
      })}
    >
      {hasUrgentChild ? (
        <View
          accessibilityLabel={t("hierarchy.childActivity", { status: t(`status.${familyUrgent}`) })}
          style={{
            width: 6,
            height: 6,
            borderRadius: 3,
            backgroundColor: dotColor,
          }}
        />
      ) : null}
      {showCount ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 1 }}>
          <Icon
            name={collapsed ? "ChevronRight" : "ChevronDown"}
            size={10}
            color={theme.colors.foregroundMuted}
          />
          <Text
            style={{
              color: hasUrgentChild ? dotColor : theme.colors.foregroundMuted,
              fontSize: Math.max(10, fontSize - 1),
              lineHeight: fontSize + 2,
              fontWeight: "500",
            }}
          >
            {descendantCount}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
});
