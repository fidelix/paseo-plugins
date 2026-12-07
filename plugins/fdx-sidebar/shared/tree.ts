import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** Timestamped row keys, so the oldest entries can be pruned at `MAX_EXPANDED`. */
const timestampMap = z.record(z.string(), z.number()).default({});

/**
 * Device-scoped local agent drawer state: which workspace rows show their local agents,
 * which local agent rows show their same-workspace sub-agents, and explicit collapses
 * (used to remember when a user manually collapsed a multi-agent workspace under
 * `autoExpandMultiAgent`).
 */
export const treeSettings = defineSettings({
  id: "tree",
  scope: "device",
  version: 1,
  schema: z.object({
    workspaces: timestampMap,
    agents: timestampMap,
    collapsedWorkspaces: timestampMap,
    collapsedAgents: timestampMap,
  }),
});

export type TreeState = z.output<typeof treeSettings.schema>;
export type TreeKind = "workspaces" | "agents";

export const EMPTY_TREE: TreeState = treeSettings.schema.parse({});

const MAX_EXPANDED = 500;

function prune(record: Record<string, number>): Record<string, number> {
  const entries = Object.entries(record);
  return entries.length > MAX_EXPANDED
    ? Object.fromEntries(entries.sort(([, a], [, b]) => b - a).slice(0, MAX_EXPANDED))
    : record;
}

export function setExpanded(
  state: TreeState,
  kind: TreeKind,
  key: string,
  value: boolean,
  at: number,
): TreeState {
  const next = { ...state[kind] };
  if (value) next[key] = at;
  else delete next[key];

  if (kind === "workspaces") {
    const collapsed = { ...state.collapsedWorkspaces };
    if (value) delete collapsed[key];
    else collapsed[key] = at;
    return {
      ...state,
      workspaces: prune(next),
      collapsedWorkspaces: prune(collapsed),
    };
  }

  const collapsedAgents = { ...state.collapsedAgents };
  if (value) delete collapsedAgents[key];
  else collapsedAgents[key] = at;
  return {
    ...state,
    agents: prune(next),
    collapsedAgents: prune(collapsedAgents),
  };
}
