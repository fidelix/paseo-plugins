import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** Expanded rows by ref key, with when they were expanded so the oldest can be dropped. */
const expanded = z.record(z.string(), z.number()).default({});

/**
 * Device-scoped tree state: which workspace rows show their agents, and which agent rows show their
 * sub-agents. Rows start collapsed; only expanded ones are stored.
 */
export const treeSettings = defineSettings({
  id: "tree",
  scope: "device",
  version: 1,
  schema: z.object({
    workspaces: expanded,
    agents: expanded,
  }),
});

export type TreeState = z.output<typeof treeSettings.schema>;
export type TreeKind = keyof TreeState;

export const EMPTY_TREE: TreeState = treeSettings.schema.parse({});

const MAX_EXPANDED = 500;

export function setExpanded(state: TreeState, kind: TreeKind, key: string, value: boolean, at: number): TreeState {
  const next = { ...state[kind] };
  if (value) next[key] = at;
  else delete next[key];
  const entries = Object.entries(next);
  const kept =
    entries.length > MAX_EXPANDED ? Object.fromEntries(entries.sort(([, a], [, b]) => b - a).slice(0, MAX_EXPANDED)) : next;
  return { ...state, [kind]: kept };
}
