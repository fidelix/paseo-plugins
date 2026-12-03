import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import { type WorkspaceRef, useWorkspace } from "@getpaseo/plugin/client";
import { memo, useMemo } from "react";
import { View } from "react-native";
import { readFdxMetadata } from "../shared/metadata-keys";
import { type ResolvedStage, STAGES, type StageSignals, resolveStage } from "../shared/stage";
import { withAlpha } from "../shared/colors";
import { indicatorColor } from "./status-indicator";
import { type WorkspaceDescriptor, useWorkspaceDescriptor } from "./workspace-descriptors";

const hasDiff = (item: { diffStat: { additions: number; deletions: number } | null }) =>
  (item.diffStat?.additions ?? 0) + (item.diffStat?.deletions ?? 0) > 0;

export function stageSignals(descriptor: WorkspaceDescriptor | null, diff: boolean): StageSignals {
  const pr = descriptor?.githubRuntime?.pullRequest ?? null;
  return {
    pullRequest: pr
      ? {
          state: pr.state,
          isMerged: pr.isMerged,
          isDraft: pr.isDraft ?? false,
          reviewDecision: pr.reviewDecision ?? null,
        }
      : null,
    hasDiff: diff,
  };
}

/** The workspace's stage: the one an agent or the user marked in `fdx.stage`, else the one its pull request implies. */
export function useWorkspaceStage(reference: WorkspaceRef): ResolvedStage {
  const descriptor = useWorkspaceDescriptor(reference);
  const diff = useWorkspace(reference, hasDiff) ?? false;
  const metadata = descriptor?.metadata;
  const pr = descriptor?.githubRuntime?.pullRequest;
  return useMemo(
    () => resolveStage(readFdxMetadata(metadata), stageSignals(descriptor, diff)),
    // The stage reads only metadata, the pull request, and the diff; other descriptor updates keep it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [metadata, pr, diff],
  );
}

/** The current station's color: the workspace's status dot color, or a quiet gray when it is done. */
export function stageColor(theme: PluginTheme, indicator: WorkspaceIndicator | undefined): string {
  if (!indicator || indicator === "done") return withAlpha(theme.colors.foreground, 0.55);
  return indicatorColor(theme, indicator);
}

const STATION = 5;
const CURRENT = 8;

/**
 * The stage track at the start of line 2: one dot per stage, joined by a line up to the current stage (in the
 * status color) and dashed past it. Its left edge sits under the status dot.
 */
export const StageTrack = memo(function StageTrack({
  index,
  color,
  theme,
  width = 52,
  count = STAGES.length,
}: {
  index: number;
  color: string;
  theme: PluginTheme;
  width?: number;
  count?: number;
}) {
  const passed = withAlpha(theme.colors.foreground, 0.35);
  const ahead = withAlpha(theme.colors.foreground, 0.18);
  const step = (width - CURRENT) / Math.max(1, count - 1);
  const center = (i: number) => CURRENT / 2 + i * step;
  return (
    <View style={{ width, height: CURRENT, flexShrink: 0 }}>
      {index > 0 ? (
        <View
          style={{
            position: "absolute",
            top: CURRENT / 2 - 1,
            left: center(0),
            width: center(index) - center(0),
            height: 2,
            borderRadius: 1,
            backgroundColor: passed,
          }}
        />
      ) : null}
      {index < count - 1 ? (
        <View
          style={{
            position: "absolute",
            top: CURRENT / 2 - 0.5,
            left: center(index),
            width: center(count - 1) - center(index),
            height: 0,
            borderTopWidth: 1,
            borderStyle: "dashed",
            borderColor: ahead,
          }}
        />
      ) : null}
      {Array.from({ length: count }, (_, i) => {
        const current = i === index;
        const size = current ? CURRENT : STATION;
        return (
          <View
            key={i}
            style={{
              position: "absolute",
              top: (CURRENT - size) / 2,
              left: center(i) - size / 2,
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: current ? color : i < index ? passed : "transparent",
              borderWidth: i > index ? 1 : 0,
              borderColor: ahead,
            }}
          />
        );
      })}
    </View>
  );
});
