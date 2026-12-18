// Local agent persistence for the Cursor SDK runtime.
//
// Sessions use the SDK's SQLite store (`@cursor/sdk/sqlite`): indexed rows
// plus one blob database per agent, so a read or write touches only the rows
// it needs. Do not switch to `JsonlLocalAgentStore`: it re-reads, re-parses
// and rewrites a whole NDJSON file on every operation, and with every agent
// sharing one store the plugin process ran out of heap within minutes.
import { createHash } from "node:crypto";
import path from "node:path";
import { loadCursorSdkSqlite } from "./cursor-sdk-loader.js";
import type {
  CursorLocalAgentDocument,
  CursorLocalAgentRunDocument,
  CursorLocalAgentStore,
} from "./cursor-sdk-loader.js";

const TERMINAL_RUN_STATUSES = new Set(["finished", "error", "cancelled", "expired"]);

/** One open store per state root, shared by every session in that workspace. */
const openStores = new Map<string, Promise<CursorLocalAgentStore>>();

/**
 * SQLite state root for a workspace: `<root>/sqlite/<sha256(cwd)>`. Scoped per
 * cwd because the SDK store filters agents by its `workspaceRef`.
 */
export function sqliteStateRoot(root: string, cwd: string): string {
  const digest = createHash("sha256").update(path.resolve(cwd)).digest("hex").slice(0, 32);
  return path.join(root, "sqlite", digest);
}

/** `<stateRoot>/agents/agent-<sha256(agentId)>/store.db`, matching the SDK. */
export function agentStoreDbPathAt(stateRoot: string, agentId: string): string {
  const digest = createHash("sha256").update(agentId).digest("hex");
  return path.join(stateRoot, "agents", `agent-${digest}`, "store.db");
}

/** `<stateRoot>/agents/agent-<sha256(agentId)>/store.db`, matching the SDK. */
export function agentStoreDbPath(root: string, cwd: string, agentId: string): string {
  return agentStoreDbPathAt(sqliteStateRoot(root, cwd), agentId);
}

/**
 * Per-state-root async lock. Retention (server/retention.ts) holds it while
 * disposing a store to VACUUM or remove its directory; store creation takes
 * it too, so an open never races that teardown. Cache hits skip the lock.
 */
const storeLocks = new Map<string, Promise<void>>();

export async function withStoreLock<T>(
  stateRoot: string,
  fn: () => Promise<T>,
): Promise<T> {
  const previous = storeLocks.get(stateRoot) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = previous.then(() => current);
  storeLocks.set(stateRoot, queued);
  await previous.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (storeLocks.get(stateRoot) === queued) storeLocks.delete(stateRoot);
  }
}

/**
 * Live agents retention must never delete, refcounted per state root: every
 * session open protects its agent until its runtime closes, so overlapping
 * sessions on one agent (or a review-mode reopen) stay protected throughout.
 */
const protectedAgents = new Map<string, Map<string, number>>();

export function protectAgent(stateRoot: string, agentId: string): void {
  let perRoot = protectedAgents.get(stateRoot);
  if (!perRoot) protectedAgents.set(stateRoot, (perRoot = new Map()));
  perRoot.set(agentId, (perRoot.get(agentId) ?? 0) + 1);
}

export function releaseAgent(stateRoot: string, agentId: string): void {
  const perRoot = protectedAgents.get(stateRoot);
  if (!perRoot) return;
  const count = (perRoot.get(agentId) ?? 0) - 1;
  if (count > 0) perRoot.set(agentId, count);
  else perRoot.delete(agentId);
  if (perRoot.size === 0) protectedAgents.delete(stateRoot);
}

export function isAgentProtected(stateRoot: string, agentId: string): boolean {
  return (protectedAgents.get(stateRoot)?.get(agentId) ?? 0) > 0;
}

/** True while any agent in this state root is live in this process. */
export function hasProtectedAgents(stateRoot: string): boolean {
  return (protectedAgents.get(stateRoot)?.size ?? 0) > 0;
}

// Agent.create can yield before it assigns an ID or writes its first row.
// Protect the whole store during that gap, including concurrent opens.
const openingSessions = new Map<string, number>();

export async function withSessionOpening<T>(stateRoot: string, open: () => Promise<T>): Promise<T> {
  openingSessions.set(stateRoot, (openingSessions.get(stateRoot) ?? 0) + 1);
  try {
    return await open();
  } finally {
    const remaining = openingSessions.get(stateRoot)! - 1;
    if (remaining) openingSessions.set(stateRoot, remaining);
    else openingSessions.delete(stateRoot);
  }
}

export function storeInUse(stateRoot: string): boolean {
  return openingSessions.has(stateRoot) || hasProtectedAgents(stateRoot);
}

/** Snapshot of the agents retention must not delete in this state root. */
export function protectedAgentIds(stateRoot: string): Set<string> {
  return new Set(protectedAgents.get(stateRoot)?.keys() ?? []);
}

const persistWarnings = new Set<string>();

/**
 * Set `persistRunEvents` on the shared store object. The SDK reads it when
 * it builds store adapters for Agent.create/resume, so applying it on every
 * open is enough for the next runtime; live runtimes keep the value they
 * were built with. Failure here only means run events keep being recorded.
 */
function applyPersistRunEvents(
  store: CursorLocalAgentStore,
  persist: boolean,
  stateRoot: string,
): void {
  try {
    store.persistRunEvents = persist;
  } catch (error) {
    if (persistWarnings.has(stateRoot)) return;
    persistWarnings.add(stateRoot);
    console.error(
      `cursor-sdk provider: cannot set persistRunEvents on the local store (${error instanceof Error ? error.message : String(error)}); run events will keep being recorded`,
    );
  }
}

/**
 * Open (or reuse) the store at an explicit state root. `workspaceRef` only
 * scopes the SDK's adapters, which retention never builds, so sweeps may
 * pass any value; the cache is keyed by state root either way.
 */
export function openStoreAt(
  stateRoot: string,
  workspaceRef: string,
): Promise<CursorLocalAgentStore> {
  const existing = openStores.get(stateRoot);
  if (existing) return existing;
  return withStoreLock(stateRoot, async () => {
    const raced = openStores.get(stateRoot);
    if (raced) return raced;
    const { SqliteLocalAgentStore } = loadCursorSdkSqlite();
    const store = SqliteLocalAgentStore.open({ workspaceRef, stateRoot });
    // A failed open must not be cached: the next session retries it.
    store.catch(() => {
      if (openStores.get(stateRoot) === store) openStores.delete(stateRoot);
    });
    openStores.set(stateRoot, store);
    return store;
  });
}

export async function openLocalStore(
  root: string,
  cwd: string,
  options?: { persistRunEvents?: boolean },
): Promise<CursorLocalAgentStore> {
  const stateRoot = sqliteStateRoot(root, cwd);
  const store = await openStoreAt(stateRoot, cwd);
  if (options?.persistRunEvents !== undefined) {
    applyPersistRunEvents(store, options.persistRunEvents, stateRoot);
  }
  return store;
}

/**
 * Evict and dispose one store. Callers doing teardown that must not race
 * opens (VACUUM, directory removal) hold `withStoreLock` around this.
 */
export async function closeLocalStore(stateRoot: string): Promise<void> {
  const store = openStores.get(stateRoot);
  openStores.delete(stateRoot);
  if (!store) return;
  await store.then((opened) => opened.dispose?.()).catch(() => undefined);
}

export async function closeLocalStores(): Promise<void> {
  const stores = [...openStores.values()];
  openStores.clear();
  await Promise.all(
    stores.map((store) => store.then((opened) => opened.dispose?.()).catch(() => undefined)),
  );
}

/**
 * A run the store still marks queued/running after the process that owned it
 * died (plugin crash, reload) blocks every later send with "Agent … already
 * has active run". Callers must only use this when no run for the agent is
 * live in this process. Marks the run cancelled and frees the agent; returns
 * the settled run id, or null when there was nothing to settle.
 */
export async function settleOrphanedRun(
  store: CursorLocalAgentStore,
  agentId: string,
): Promise<string | null> {
  const agent = await store.agents.get({ agentId });
  if (!agent?.activeRunId) return null;
  const run = await store.runs.get({ agentId, runId: agent.activeRunId });
  if (run && TERMINAL_RUN_STATUSES.has(run.status)) return null;
  const now = Date.now();
  if (run) await store.runs.update({ run: settledRun(run, now) });
  await store.agents.update({ agent: settledAgent(agent, now) });
  return agent.activeRunId;
}

function settledRun(run: CursorLocalAgentRunDocument, now: number): CursorLocalAgentRunDocument {
  return { ...run, status: "cancelled", updatedAt: now, endedAt: now };
}

function settledAgent(agent: CursorLocalAgentDocument, now: number): CursorLocalAgentDocument {
  return {
    ...agent,
    activeRunId: null,
    status: agent.status === "running" ? "idle" : agent.status,
    updatedAt: now,
  };
}
