import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import { FDX_AGENT_METADATA_KEYS } from "../shared/metadata-keys";
import type { ForestUrgency } from "../shared/forest";
import type { MessageKey } from "./i18n";

/** Section order is distinct from urgency: ready to review comes before working. */
export const STATUS_TITLES = {
  needs_input: "statusSection.needsInput",
  failed: "statusSection.failed",
  attention: "statusSection.readyToReview",
  running: "statusSection.working",
  waiting: "statusSection.waiting",
  done: "statusSection.done",
} as const satisfies Record<WorkspaceIndicator, MessageKey>;
export const STATUS_ORDER = Object.keys(STATUS_TITLES) as WorkspaceIndicator[];

/** A newer host can send states absent from our SDK. Keep them visible and out of default archives. */
export function normalizeIndicator(value: string): WorkspaceIndicator {
  return Object.prototype.hasOwnProperty.call(STATUS_TITLES, value) ? (value as WorkspaceIndicator) : "waiting";
}

export function byIndicator(workspace: Pick<PluginWorkspaceSnapshot, "indicator">): WorkspaceIndicator {
  return normalizeIndicator(workspace.indicator);
}

/** The tool writes the active id before the card appears. Only prompt once the turn is over. */
export function pendingGrillId(agent: Pick<PluginAgentSnapshot, "background" | "status" | "metadata">): string | null {
  if (agent.background || agent.status !== "idle") return null;
  const active = agent.metadata?.[FDX_AGENT_METADATA_KEYS.grillActive];
  if (!active || typeof active !== "object" || Array.isArray(active)) return null;
  const { roundId, at } = active;
  if (typeof roundId !== "string" || !roundId.trim() || typeof at !== "string") return null;
  const history = agent.metadata[FDX_AGENT_METADATA_KEYS.grillSubmitted];
  if (history && typeof history === "object" && !Array.isArray(history)) {
    const end = history[roundId];
    if (end && typeof end === "object" && !Array.isArray(end)) {
      if (end.status === "submitted" || end.status === "superseded") return null;
    }
  }
  return roundId;
}

/** Use the same host-qualified keys for rows, status groups, rollups and bulk archive. */
export function sidebarIndicator(pending: ReadonlySet<string>) {
  return (workspace: Pick<PluginWorkspaceSnapshot, "indicator" | "ref">): WorkspaceIndicator =>
    pending.has(workspace.ref.key) ? "needs_input" : byIndicator(workspace);
}

/** Waiting on background work counts as running for family rollups and descendant archive safety. */
export function indicatorToUrgency(value: string | undefined): ForestUrgency {
  if (value === undefined) return "idle";
  const indicator = normalizeIndicator(value);
  if (indicator === "done") return "idle";
  return indicator === "waiting" ? "running" : indicator;
}

export function archiveHoldReason(indicator: WorkspaceIndicator | undefined) {
  if (indicator === "needs_input") return "needsInput";
  if (indicator === "running") return "running";
  if (indicator === "done" || indicator === "failed" || indicator === "attention") return null;
  return "waiting";
}
