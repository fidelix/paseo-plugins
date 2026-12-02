import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { memo } from "react";
import { Pressable, Text, View } from "react-native";
import type { DensityMetrics } from "../shared/display-settings";
import type { DescendantStatusCounts, ForestUrgency } from "../shared/forest";
import { useT } from "./i18n";
import { STATUS_SLOT_SIZE, indicatorColor } from "./status-indicator";

const DOT_GAP = 8;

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
 * Optional Orca-style `"N children"` summary chip rendered below line 2 on parent workspaces.
 * Clicking expands or collapses the child workspace subtree and displays live urgency rollups.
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

  const chipFontSize = Math.max(10, metrics.secondaryFontSize - 1);
  const label = t("hierarchy.childrenCount", { count: descendantCount });
  const a11yLabel = t(collapsed ? "hierarchy.expandChildren" : "hierarchy.collapseChildren", {
    count: descendantCount,
    name: parentName,
  });

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingLeft: STATUS_SLOT_SIZE + DOT_GAP,
        marginTop: 2,
      }}
    >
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
          gap: 5,
          paddingHorizontal: 6,
          paddingVertical: 1.5,
          borderRadius: 5,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: pressed || hovered ? theme.colors.surface2 : theme.colors.surface1,
        })}
      >
        <Icon
          name={collapsed ? "ChevronRight" : "ChevronDown"}
          size={10}
          color={theme.colors.foregroundMuted}
        />
        <Text
          numberOfLines={1}
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: chipFontSize,
            lineHeight: chipFontSize + 3,
            fontWeight: "500",
          }}
        >
          {label}
        </Text>
        <StatusCountPip
          count={counts.needsInput}
          color={indicatorColor(theme, "needs_input")}
          fontSize={chipFontSize}
        />
        <StatusCountPip
          count={counts.failed}
          color={indicatorColor(theme, "failed")}
          fontSize={chipFontSize}
        />
        <StatusCountPip
          count={counts.running}
          color={indicatorColor(theme, "running")}
          fontSize={chipFontSize}
        />
        <StatusCountPip
          count={counts.attention}
          color={indicatorColor(theme, "attention")}
          fontSize={chipFontSize}
        />
      </Pressable>
    </View>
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

/** Persistent multi-agent pill rendered on line 1 when a workspace has >1 live local agent. */
export const LocalAgentsPill = memo(function LocalAgentsPill({
  count,
  urgent,
  expanded,
  onToggle,
  theme,
  fontSize,
}: {
  count: number;
  urgent: ForestUrgency;
  expanded: boolean;
  onToggle: () => void;
  theme: PluginTheme;
  fontSize: number;
}) {
  const t = useT();
  const hasUrgent = urgent !== "idle";
  const accent = hasUrgent ? indicatorColor(theme, urgent) : theme.colors.foregroundMuted;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("tree.localAgentsCount", { count })}
      accessibilityState={{ expanded }}
      onPress={(event) => {
        (event as { stopPropagation?: () => void }).stopPropagation?.();
        onToggle();
      }}
      hitSlop={4}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 2,
        paddingHorizontal: 4,
        paddingVertical: 1,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: hasUrgent ? accent : theme.colors.border,
        backgroundColor: pressed || hovered ? theme.colors.surface2 : theme.colors.surface1,
        flexShrink: 0,
      })}
    >
      <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={10} color={accent} />
      <Text
        style={{
          color: accent,
          fontSize: Math.max(10, fontSize - 1),
          lineHeight: fontSize + 1,
          fontWeight: "600",
        }}
      >
        {count}
      </Text>
    </Pressable>
  );
});
