import type { PluginPaseoApi } from "@getpaseo/plugin/client";
import { useCallback, useSyncExternalStore } from "react";
import { archiveOne, ArchiveWarning } from "./archive";
import { type ArchiveTarget, errorText } from "./archive-many";

/** What a workspace row shows about its archive. `blocked` waits for the user to archive anyway or cancel. */
export type ArchiveState = { readonly phase: "archiving" } | { readonly phase: "blocked"; readonly warning: ArchiveWarning };

const ARCHIVING: ArchiveState = { phase: "archiving" };

// Kept outside the rows: a row unmounts when its section collapses, and its hover buttons on every pointer leave.
const states = new Map<string, ArchiveState>();
const listeners = new Set<() => void>();

export function archiveStateOf(key: string): ArchiveState | undefined {
  return states.get(key);
}

export function setArchiveState(keys: readonly string[], state: ArchiveState | undefined) {
  for (const key of keys) {
    if (state) states.set(key, state);
    else states.delete(key);
  }
  listeners.forEach((listener) => listener());
}

/** Shows the row as archiving, before the host reports it. */
export const markArchiving = (keys: readonly string[]) => setArchiveState(keys, ARCHIVING);

/** Ends a row's progress: a warning asks in the row, anything else clears it. */
export function settleArchive(key: string, warning?: ArchiveWarning) {
  setArchiveState([key], warning ? { phase: "blocked", warning } : undefined);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useArchiveState(key: string): ArchiveState | undefined {
  const read = useCallback(() => states.get(key), [key]);
  return useSyncExternalStore(subscribe, read, read);
}

/** Whether any of these workspaces waits for the user to accept a warning. */
export function useAnyBlocked(keys: ReadonlySet<string>): boolean {
  const read = useCallback(() => [...keys].some((key) => states.get(key)?.phase === "blocked"), [keys]);
  return useSyncExternalStore(subscribe, read, read);
}

/** Archives one workspace with its progress in the row. `target.warning` is the warning the user accepted. */
export async function archiveInRow(paseo: PluginPaseoApi, target: ArchiveTarget, onError: (message: string) => void) {
  const { key } = target.ref;
  if (states.get(key)?.phase === "archiving") return;
  markArchiving([key]);
  try {
    await archiveOne(paseo, target.ref, target.warning);
    settleArchive(key);
  } catch (failure) {
    const warning = failure instanceof ArchiveWarning ? failure : undefined;
    settleArchive(key, warning);
    if (!warning) onError(errorText(failure));
  }
}
