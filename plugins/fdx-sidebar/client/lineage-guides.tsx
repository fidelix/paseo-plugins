import type { PluginTheme } from "@getpaseo/plugin";
import { memo } from "react";
import { View } from "react-native";
import type { LineageGuides } from "../shared/forest";
import { STATUS_SLOT_SIZE } from "./status-indicator";
import { TREE_STEP } from "./workspace-row";

const GUIDE_WIDTH = 1;
const ELBOW_RADIUS = 6;

/**
 * Orca-style lineage guides overlaid behind a workspace row:
 * - Vertical rails for every ancestor depth whose branch continues below this row
 * - `├` tee or rounded `└` elbow connecting from the parent column into this row's status slot
 * - Downward stem beneath this row's status slot when its child workspaces are expanded
 *
 * Uses pure React Native Views (`pointerEvents="none"`) so Desktop, Web, and Mobile render identically.
 */
export const LineageGuidesOverlay = memo(function LineageGuidesOverlay({
  guides,
  depth,
  baseIndent,
  rowPaddingVertical,
  primaryLineHeight,
  theme,
}: {
  guides: LineageGuides;
  depth: number;
  baseIndent: number;
  rowPaddingVertical: number;
  primaryLineHeight: number;
  theme: PluginTheme;
}) {
  if (depth === 0 && !guides.hasDownwardStem) return null;

  const color = theme.colors.border;
  const centerY = rowPaddingVertical + Math.round(primaryLineHeight / 2);
  const columnX = (level: number) =>
    baseIndent + level * TREE_STEP + Math.floor(STATUS_SLOT_SIZE / 2);

  const parentX = depth > 0 ? columnX(depth - 1) : 0;
  const childEdgeX = baseIndent + depth * TREE_STEP - 2;
  const armWidth = Math.max(4, childEdgeX - parentX);
  const ownX = columnX(depth);
  const stemTop = centerY + Math.ceil(STATUS_SLOT_SIZE / 2) + 1;

  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
      }}
    >
      {/* Continuing vertical rails for ancestor levels 0 .. depth - 2 */}
      {guides.rails.map((active, level) =>
        active ? (
          <View
            key={level}
            style={{
              position: "absolute",
              left: columnX(level),
              top: 0,
              bottom: 0,
              width: GUIDE_WIDTH,
              backgroundColor: color,
              opacity: 0.7,
            }}
          />
        ) : null,
      )}

      {/* Tee (├) connector into this row when siblings follow below */}
      {depth > 0 && guides.connector === "tee" ? (
        <>
          <View
            style={{
              position: "absolute",
              left: parentX,
              top: 0,
              bottom: 0,
              width: GUIDE_WIDTH,
              backgroundColor: color,
              opacity: 0.7,
            }}
          />
          <View
            style={{
              position: "absolute",
              left: parentX,
              top: centerY,
              width: armWidth,
              height: GUIDE_WIDTH,
              backgroundColor: color,
              opacity: 0.7,
            }}
          />
        </>
      ) : null}

      {/* Rounded elbow (└) connector into the last child of a parent */}
      {depth > 0 && guides.connector === "elbow" ? (
        <View
          style={{
            position: "absolute",
            left: parentX,
            top: 0,
            width: armWidth,
            height: centerY + GUIDE_WIDTH,
            borderLeftWidth: GUIDE_WIDTH,
            borderBottomWidth: GUIDE_WIDTH,
            borderBottomLeftRadius: ELBOW_RADIUS,
            borderColor: color,
            opacity: 0.7,
          }}
        />
      ) : null}

      {/* Downward stem beneath this parent's status slot into its first expanded child */}
      {guides.hasDownwardStem ? (
        <View
          style={{
            position: "absolute",
            left: ownX,
            top: stemTop,
            bottom: 0,
            width: GUIDE_WIDTH,
            backgroundColor: color,
            opacity: 0.7,
          }}
        />
      ) : null}
    </View>
  );
});
