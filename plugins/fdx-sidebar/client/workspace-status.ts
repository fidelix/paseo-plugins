import type { PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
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
