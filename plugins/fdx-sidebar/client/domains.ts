import { useSettings } from "@getpaseo/plugin/client";
import { useCallback, useMemo } from "react";
import { type Domain, EMPTY_DOMAIN_SETTINGS, domainIdFor, domainSettings } from "../shared/domains";
import { EMPTY_PROJECT_SHORTCUTS, MAX_PROJECT_SHORTCUTS, focusSettings, projectShortcutSettings } from "../shared/focus";
import { useSyncedSettings } from "./synced-settings";

const NO_DOMAINS: readonly Domain[] = [];

/** Drops cleared optional fields, so a saved domain holds only what is set. */
function withoutEmpty(domain: Domain): Domain {
  const next: Domain = { id: domain.id, label: domain.label };
  return {
    ...next,
    ...(domain.icon ? { icon: domain.icon } : {}),
    ...(domain.color ? { color: domain.color } : {}),
    ...(domain.description ? { description: domain.description } : {}),
    ...(domain.branchPrefixes && domain.branchPrefixes.length > 0 ? { branchPrefixes: domain.branchPrefixes } : {}),
    ...(domain.pathPatterns && domain.pathPatterns.length > 0 ? { pathPatterns: domain.pathPatterns } : {}),
  };
}

/** Saved domains per shared project key (synced across devices), with setters. */
export function useDomainSettings() {
  const state = useSyncedSettings(domainSettings);
  const doc = state.status === "ready" ? state.values : EMPTY_DOMAIN_SETTINGS;
  const domainsOf = useCallback((projectKey: string) => doc.projects[projectKey]?.domains ?? NO_DOMAINS, [doc]);
  const save = useCallback(
    (projectKey: string, next: readonly Domain[]): Promise<boolean> => {
      if (state.status !== "ready") return Promise.resolve(false);
      return state.save(
        { ...state.values, projects: { ...state.values.projects, [projectKey]: { domains: [...next] } } },
        state.revision,
      );
    },
    [state],
  );
  /** Adds a domain (saving the shown-but-unsaved ones too, so their order holds) and returns its id. */
  const addDomain = useCallback(
    (projectKey: string, shown: readonly Domain[], fields: Omit<Domain, "id">): string | null => {
      const label = fields.label.trim();
      if (!label) return null;
      const id = domainIdFor(label, new Set(shown.map((domain) => domain.id)));
      void save(projectKey, [...shown, withoutEmpty({ ...fields, id, label })]);
      return id;
    },
    [save],
  );
  const updateDomain = useCallback(
    (projectKey: string, shown: readonly Domain[], id: string, patch: Partial<Omit<Domain, "id">>) =>
      save(
        projectKey,
        shown.map((domain) => (domain.id === id ? withoutEmpty({ ...domain, ...patch }) : domain)),
      ),
    [save],
  );
  const removeDomain = useCallback(
    (projectKey: string, shown: readonly Domain[], id: string) =>
      save(
        projectKey,
        shown.filter((domain) => domain.id !== id),
      ),
    [save],
  );
  const moveDomain = useCallback(
    (projectKey: string, shown: readonly Domain[], id: string, offset: -1 | 1) => {
      const index = shown.findIndex((domain) => domain.id === id);
      const target = index + offset;
      if (index < 0 || target < 0 || target >= shown.length) return Promise.resolve(false);
      const next = [...shown];
      [next[index], next[target]] = [next[target], next[index]];
      return save(projectKey, next);
    },
    [save],
  );
  return { ready: state.status === "ready", domainsOf, addDomain, updateDomain, removeDomain, moveDomain };
}

const IDENTITY = (key: string) => key;

/** The project shown in project mode on this device, and the synced shortcut tiles. */
export function useFocus(identityOfKey: (key: string) => string = IDENTITY) {
  const focus = useSettings(focusSettings);
  const shortcutsState = useSyncedSettings(projectShortcutSettings);
  const rawShortcuts =
    shortcutsState.status === "ready" ? shortcutsState.values.projects : EMPTY_PROJECT_SHORTCUTS.projects;
  const shortcuts = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const key of rawShortcuts) {
      const canonical = identityOfKey(key);
      if (!seen.has(canonical)) {
        seen.add(canonical);
        out.push(canonical);
      }
    }
    return out;
  }, [rawShortcuts, identityOfKey]);
  const stored = focus.status === "ready" && focus.values.project ? identityOfKey(focus.values.project) : null;
  const previous = focus.status === "ready" && focus.values.previous ? identityOfKey(focus.values.previous) : null;
  const setFocus = useCallback(
    (projectKey: string) => {
      const canonical = identityOfKey(projectKey);
      if (focus.status !== "ready") return;
      const current = focus.values.project ? identityOfKey(focus.values.project) : null;
      if (current === canonical && focus.values.project === canonical) return;
      void focus.save({ project: canonical, previous: current }, focus.revision);
    },
    [focus, identityOfKey],
  );
  const toggleShortcut = useCallback(
    (projectKey: string) => {
      if (shortcutsState.status !== "ready") return;
      const canonical = identityOfKey(projectKey);
      const current = shortcutsState.values.projects;
      const canonicalCurrent: string[] = [];
      for (const key of current) {
        const mapped = identityOfKey(key);
        if (!canonicalCurrent.includes(mapped)) canonicalCurrent.push(mapped);
      }
      const next = canonicalCurrent.includes(canonical)
        ? canonicalCurrent.filter((key) => key !== canonical)
        : [...canonicalCurrent, canonical].slice(0, MAX_PROJECT_SHORTCUTS);
      void shortcutsState.save({ ...shortcutsState.values, projects: next }, shortcutsState.revision);
    },
    [shortcutsState, identityOfKey],
  );
  return useMemo(
    () => ({ stored, previous, shortcuts, setFocus, toggleShortcut }),
    [stored, previous, shortcuts, setFocus, toggleShortcut],
  );
}
