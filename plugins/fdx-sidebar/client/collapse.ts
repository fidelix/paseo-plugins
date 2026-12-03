import { useSettings } from "@getpaseo/plugin/client";
import { useCallback, useMemo, useState } from "react";
import { type CollapseKind, EMPTY_COLLAPSE, collapseSettings } from "../shared/collapse";
import { translateRecord } from "../shared/groups";

export interface CollapseTargets {
  groups?: readonly string[];
  projects?: readonly string[];
  sections?: readonly string[];
  children?: readonly string[];
  pinned?: boolean;
}

/** Collapse lookups and toggles; the view and the group menu need nothing else. */
export interface CollapseControls {
  isCollapsed(kind: CollapseKind, id: string): boolean;
  /** Checks whether a parent workspace's child subtree is collapsed, respecting `defaultCollapsed`. */
  isChildrenCollapsed(workspaceKey: string, defaultCollapsed: boolean): boolean;
  toggle(kind: CollapseKind, id: string): Promise<boolean>;
  toggleChildren(workspaceKey: string, defaultCollapsed: boolean): Promise<boolean>;
  /** Collapses or expands every id in `ids` in one save. */
  setCollapsed(kind: CollapseKind, ids: readonly string[], value: boolean): Promise<boolean>;
  /** Expands the given groups, projects, sections, child subtrees, and (when `pinned`) the Pinned section in one save. */
  expand(targets: CollapseTargets): Promise<boolean>;
  /** Collapses or expands the given groups, projects, sections, child subtrees, and (when `pinned`) the Pinned section in one save. */
  setMany(targets: CollapseTargets, value: boolean): Promise<boolean>;
  readonly pinnedCollapsed: boolean;
  togglePinned(): Promise<boolean>;
}

/**
 * Device-scoped collapsed groups, projects, status and label sections, child workspace subtrees,
 * and Pinned section, with lookups and toggles.
 * Toggling records an explicit choice; headings without one follow `collapsedByDefault`,
 * while child workspace subtrees follow `childrenCollapsedByDefault`.
 */
export function useCollapse(resolveProjectKey: (key: string) => string = (key) => key) {
  const state = useSettings(collapseSettings);
  const stored = state.status === "ready" ? state.values : EMPTY_COLLAPSE;
  /** Optimistic per-parent child collapse state so clicking collapse/expand responds on the exact frame. */
  const [pendingChildren, setPendingChildren] = useState<Record<string, boolean>>({});
  const values = useMemo(
    () => ({ ...stored, projects: translateRecord(stored.projects, resolveProjectKey) }),
    [stored, resolveProjectKey],
  );
  const collapsedByDefault = values.collapsedByDefault;
  const isCollapsed = useCallback(
    (kind: CollapseKind, id: string) => values[kind][id] ?? collapsedByDefault,
    [values, collapsedByDefault],
  );
  const isChildrenCollapsed = useCallback(
    (workspaceKey: string, defaultCollapsed: boolean) =>
      pendingChildren[workspaceKey] ?? values.children[workspaceKey] ?? defaultCollapsed,
    [pendingChildren, values.children],
  );
  /** Records `value` as the choice for every id in `ids` in one save. */
  const setCollapsed = useCallback(
    (kind: CollapseKind, ids: readonly string[], value: boolean): Promise<boolean> => {
      if (kind === "children" && ids.length > 0) {
        setPendingChildren((current) => {
          const next = { ...current };
          for (const id of ids) next[id] = value;
          return next;
        });
      }
      if (state.status !== "ready") return Promise.resolve(false);
      const next = { ...state.values[kind] };
      for (const id of ids) next[id] = value;
      return state.save({ ...state.values, [kind]: next }, state.revision).finally(() => {
        if (kind !== "children" || ids.length === 0) return;
        setPendingChildren((current) => {
          const updated = { ...current };
          for (const id of ids) {
            if (updated[id] === value) delete updated[id];
          }
          return updated;
        });
      });
    },
    [state],
  );
  const toggle = useCallback(
    (kind: CollapseKind, id: string): Promise<boolean> => setCollapsed(kind, [id], !isCollapsed(kind, id)),
    [setCollapsed, isCollapsed],
  );
  const toggleChildren = useCallback(
    (workspaceKey: string, defaultCollapsed: boolean): Promise<boolean> =>
      setCollapsed("children", [workspaceKey], !isChildrenCollapsed(workspaceKey, defaultCollapsed)),
    [setCollapsed, isChildrenCollapsed],
  );
  const pinnedCollapsed = values.pinned ?? collapsedByDefault;
  const togglePinned = useCallback((): Promise<boolean> => {
    if (state.status !== "ready") return Promise.resolve(false);
    return state.save({ ...state.values, pinned: !pinnedCollapsed }, state.revision);
  }, [state, pinnedCollapsed]);
  const setMany = useCallback(
    (targets: CollapseTargets, value: boolean): Promise<boolean> => {
      const childIds = targets.children ?? [];
      if (childIds.length > 0) {
        setPendingChildren((current) => {
          const next = { ...current };
          for (const id of childIds) next[id] = value;
          return next;
        });
      }
      if (state.status !== "ready") return Promise.resolve(false);
      const changed = (kind: CollapseKind) => {
        const next = { ...state.values[kind] };
        for (const id of targets[kind] ?? []) next[id] = value;
        return next;
      };
      return state
        .save(
          {
            ...state.values,
            groups: changed("groups"),
            projects: changed("projects"),
            sections: changed("sections"),
            children: changed("children"),
            pinned: targets.pinned ? value : state.values.pinned,
          },
          state.revision,
        )
        .finally(() => {
          if (childIds.length === 0) return;
          setPendingChildren((current) => {
            const updated = { ...current };
            for (const id of childIds) {
              if (updated[id] === value) delete updated[id];
            }
            return updated;
          });
        });
    },
    [state],
  );
  const expand = useCallback((targets: CollapseTargets) => setMany(targets, false), [setMany]);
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
    isChildrenCollapsed,
    toggle,
    toggleChildren,
    setCollapsed,
    expand,
    setMany,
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
  children: ReadonlySet<string>;
  pinned: boolean;
}
const freshTemporary = (narrowed: boolean): TemporaryCollapse => ({
  narrowed,
  groups: new Set(),
  projects: new Set(),
  sections: new Set(),
  children: new Set(),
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
    const setMany = (targets: CollapseTargets, value: boolean) =>
      apply((state) => ({
        ...state,
        groups: withIds(state.groups, targets.groups ?? [], value),
        projects: withIds(state.projects, targets.projects ?? [], value),
        sections: withIds(state.sections, targets.sections ?? [], value),
        children: withIds(state.children, targets.children ?? [], value),
        pinned: targets.pinned ? value : state.pinned,
      }));
    return {
      isCollapsed: (kind, id) => current[kind].has(id),
      isChildrenCollapsed: (workspaceKey) => current.children.has(workspaceKey),
      toggle: (kind, id) =>
        apply((state) => ({ ...state, [kind]: withIds(state[kind], [id], !state[kind].has(id)) })),
      toggleChildren: (workspaceKey) =>
        apply((state) => ({
          ...state,
          children: withIds(state.children, [workspaceKey], !state.children.has(workspaceKey)),
        })),
      setCollapsed: (kind, ids, value) => apply((state) => ({ ...state, [kind]: withIds(state[kind], ids, value) })),
      expand: (targets) => setMany(targets, false),
      setMany,
      pinnedCollapsed: current.pinned,
      togglePinned: () => apply((state) => ({ ...state, pinned: !state.pinned })),
    };
  }, [collapse, narrowed, current]);
}
