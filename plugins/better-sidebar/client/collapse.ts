import { useSettings } from "@getpaseo/plugin/client";
import { useCallback, useMemo, useState } from "react";
import { type CollapseKind, EMPTY_COLLAPSE, collapseSettings } from "../shared/collapse";
import { translateRecord } from "../shared/groups";

/** Collapse lookups and toggles; the view and the group menu need nothing else. */
export interface CollapseControls {
  isCollapsed(kind: CollapseKind, id: string): boolean;
  toggle(kind: CollapseKind, id: string): Promise<boolean>;
  /** Collapses or expands every id in `ids` in one save. */
  setCollapsed(kind: CollapseKind, ids: readonly string[], value: boolean): Promise<boolean>;
  /** Expands the given groups, projects, sections, and (when `pinned`) the Pinned section in one save. */
  expand(targets: {
    groups?: readonly string[];
    projects?: readonly string[];
    sections?: readonly string[];
    pinned?: boolean;
  }): Promise<boolean>;
  readonly pinnedCollapsed: boolean;
  togglePinned(): Promise<boolean>;
}

/**
 * Device-scoped collapsed groups, projects, status and label sections, and Pinned section, with lookups and toggles.
 * Toggling records an explicit choice; headings without one follow `collapsedByDefault`.
 * `resolveProjectKey` keeps choices saved under a host-qualified project key working when that
 * project is shown once for every host it exists on.
 */
export function useCollapse(resolveProjectKey: (key: string) => string = (key) => key) {
  const state = useSettings(collapseSettings);
  const stored = state.status === "ready" ? state.values : EMPTY_COLLAPSE;
  const values = useMemo(
    () => ({ ...stored, projects: translateRecord(stored.projects, resolveProjectKey) }),
    [stored, resolveProjectKey],
  );
  const collapsedByDefault = values.collapsedByDefault;
  const isCollapsed = useCallback(
    (kind: CollapseKind, id: string) => values[kind][id] ?? collapsedByDefault,
    [values, collapsedByDefault],
  );
  /** Records `value` as the choice for every id in `ids` in one save. */
  const setCollapsed = useCallback(
    (kind: CollapseKind, ids: readonly string[], value: boolean): Promise<boolean> => {
      if (state.status !== "ready") return Promise.resolve(false);
      const next = { ...state.values[kind] };
      for (const id of ids) next[id] = value;
      return state.save({ ...state.values, [kind]: next }, state.revision);
    },
    [state],
  );
  const toggle = useCallback(
    (kind: CollapseKind, id: string): Promise<boolean> => setCollapsed(kind, [id], !isCollapsed(kind, id)),
    [setCollapsed, isCollapsed],
  );
  const pinnedCollapsed = values.pinned ?? collapsedByDefault;
  const togglePinned = useCallback((): Promise<boolean> => {
    if (state.status !== "ready") return Promise.resolve(false);
    return state.save({ ...state.values, pinned: !pinnedCollapsed }, state.revision);
  }, [state, pinnedCollapsed]);
  /** Expands the given groups, projects, sections, and (when `pinned`) the Pinned section in one save. */
  const expand = useCallback(
    (targets: {
      groups?: readonly string[];
      projects?: readonly string[];
      sections?: readonly string[];
      pinned?: boolean;
    }): Promise<boolean> => {
      if (state.status !== "ready") return Promise.resolve(false);
      const opened = (kind: CollapseKind) => {
        const next = { ...state.values[kind] };
        for (const id of targets[kind] ?? []) next[id] = false;
        return next;
      };
      return state.save(
        {
          ...state.values,
          groups: opened("groups"),
          projects: opened("projects"),
          sections: opened("sections"),
          pinned: targets.pinned ? false : state.values.pinned,
        },
        state.revision,
      );
    },
    [state],
  );
  /** Changes the default for headings never toggled; explicit choices stay. */
  const setDefaultCollapsed = useCallback(
    (value: boolean): Promise<boolean> => {
      if (state.status !== "ready") return Promise.resolve(false);
      return state.save({ ...state.values, collapsedByDefault: value }, state.revision);
    },
    [state],
  );
  return {
    isCollapsed,
    toggle,
    setCollapsed,
    expand,
    pinnedCollapsed,
    togglePinned,
    collapsedByDefault,
    setDefaultCollapsed,
  };
}

interface TemporaryCollapse {
  narrowed: boolean;
  groups: ReadonlySet<string>;
  projects: ReadonlySet<string>;
  sections: ReadonlySet<string>;
  pinned: boolean;
}
const freshTemporary = (narrowed: boolean): TemporaryCollapse => ({
  narrowed,
  groups: new Set(),
  projects: new Set(),
  sections: new Set(),
  pinned: false,
});

/**
 * Collapse state as the view uses it. While `narrowed` (a search or filter is active), everything starts
 * expanded and collapse changes are kept in memory only; when narrowing ends, the stored state applies again,
 * untouched. Same shape as `useCollapse`.
 */
export function useViewCollapse(collapse: CollapseControls, narrowed: boolean): CollapseControls {
  const [temporary, setTemporary] = useState<TemporaryCollapse>(() => freshTemporary(narrowed));
  // Starting or ending narrowing resets the in-memory layer (derived state, set during render).
  const current = temporary.narrowed === narrowed ? temporary : freshTemporary(narrowed);
  if (current !== temporary) setTemporary(current);
  return useMemo((): CollapseControls => {
    if (!narrowed) return collapse;
    const apply = (next: (state: TemporaryCollapse) => TemporaryCollapse) => {
      setTemporary((state) => next(state));
      return Promise.resolve(true);
    };
    const withIds = (ids: ReadonlySet<string>, targets: readonly string[], value: boolean) => {
      const next = new Set(ids);
      for (const id of targets) {
        if (value) next.add(id);
        else next.delete(id);
      }
      return next;
    };
    return {
      isCollapsed: (kind, id) => current[kind].has(id),
      toggle: (kind, id) =>
        apply((state) => ({ ...state, [kind]: withIds(state[kind], [id], !state[kind].has(id)) })),
      setCollapsed: (kind, ids, value) => apply((state) => ({ ...state, [kind]: withIds(state[kind], ids, value) })),
      expand: (targets) =>
        apply((state) => ({
          ...state,
          groups: withIds(state.groups, targets.groups ?? [], false),
          projects: withIds(state.projects, targets.projects ?? [], false),
          sections: withIds(state.sections, targets.sections ?? [], false),
          pinned: targets.pinned ? false : state.pinned,
        })),
      pinnedCollapsed: current.pinned,
      togglePinned: () => apply((state) => ({ ...state, pinned: !state.pinned })),
    };
  }, [collapse, narrowed, current]);
}
