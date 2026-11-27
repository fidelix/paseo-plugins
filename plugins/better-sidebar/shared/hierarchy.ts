import { z } from "zod";
import { defineSyncedSettings, syncStamp } from "./synced-settings";

/** Saved parents beyond this drop the oldest first; a parent for an archived workspace is never read again. */
const MAX_PARENTS = 2000;

/**
 * Synced (shared across devices) workspace parents set by dragging, keyed by workspace ref key. A value is the parent
 * workspace's ref key, or null for the top level even when Paseo records a parent. Workspaces without an entry
 * follow Paseo's parent workspace (the workspace whose agent started them).
 */
export const hierarchySettings = defineSyncedSettings({
  id: "hierarchy",
  version: 1,
  schema: z.object({
    parents: z.record(z.string(), z.string().nullable()).default({}),
    updatedAt: syncStamp,
  }),
});

export type HierarchyState = z.output<typeof hierarchySettings.device.schema>;

export const EMPTY_HIERARCHY: HierarchyState = hierarchySettings.device.schema.parse({});

/** `state` with `key` placed under `parent` (null: top level), as the newest entry. */
export function setParent(state: HierarchyState, key: string, parent: string | null): HierarchyState {
  const parents = { ...state.parents };
  delete parents[key];
  parents[key] = parent;
  const keys = Object.keys(parents);
  for (const stale of keys.slice(0, Math.max(0, keys.length - MAX_PARENTS))) delete parents[stale];
  return { ...state, parents };
}
