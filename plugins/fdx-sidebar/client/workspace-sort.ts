import type { PluginWorkspaceSnapshot as Snapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import type { SortOrder } from "../shared/display-settings";
import { STATUS_ORDER } from "./workspace-status";

function workspaceLabel(workspace: Snapshot): string {
  return workspace.title ?? workspace.name;
}

/** Newest first; workspaces without the timestamp sort last. */
export function byTimeDesc(a: string | null, b: string | null): number {
  const left = a ? Date.parse(a) : Number.NaN;
  const right = b ? Date.parse(b) : Number.NaN;
  if (Number.isNaN(left)) return Number.isNaN(right) ? 0 : 1;
  if (Number.isNaN(right)) return -1;
  return right - left;
}

export const SORTERS: Record<Exclude<SortOrder, "priority">, (a: Snapshot, b: Snapshot) => number> = {
  name: (a, b) => workspaceLabel(a).localeCompare(workspaceLabel(b)),
  lastActivity: (a, b) => byTimeDesc(a.lastPromptAt, b.lastPromptAt) || SORTERS.name(a, b),
  statusChange: (a, b) => byStatusTime(a, b),
  created: (a, b) => byTimeDesc(a.createdAt, b.createdAt) || SORTERS.name(a, b),
};

/** Paseo's status section row order: longest-standing status last, then project, then name. */
export const byStatusTime = (a: Snapshot, b: Snapshot) =>
  byTimeDesc(a.statusEnteredAt, b.statusEnteredAt) ||
  (a.projectDisplayName ?? "").localeCompare(b.projectDisplayName ?? "") ||
  a.name.localeCompare(b.name) ||
  a.id.localeCompare(b.id) ||
  a.hostId.localeCompare(b.hostId);

export function workspaceSort(sort: SortOrder, indicator: (row: Snapshot) => WorkspaceIndicator) {
  if (sort !== "priority") return SORTERS[sort];
  return (a: Snapshot, b: Snapshot) =>
    STATUS_ORDER.indexOf(indicator(a)) - STATUS_ORDER.indexOf(indicator(b)) || byStatusTime(a, b);
}
