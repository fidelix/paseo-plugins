import { useCallback } from "react";
import { EMPTY_HIERARCHY, hierarchySettings, setParent } from "../shared/hierarchy";
import { useSyncedSettings } from "./synced-settings";

/** Workspace parents set by dragging (shared across devices), with a setter for one workspace's parent. */
export function useHierarchy() {
  const state = useSyncedSettings(hierarchySettings);
  const parents = state.status === "ready" ? state.values.parents : EMPTY_HIERARCHY.parents;
  const setWorkspaceParent = useCallback(
    (key: string, parent: string | null): Promise<boolean> => {
      if (state.status !== "ready") return Promise.resolve(false);
      return state.save(setParent(state.values, key, parent), state.revision);
    },
    [state],
  );
  return { parents, setWorkspaceParent };
}
