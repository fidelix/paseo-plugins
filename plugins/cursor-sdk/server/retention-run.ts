// Retention executor for the Cursor SDK local store (see local-store.ts for
// the store itself and retention.ts for config resolution and prune
// planning, which this file consumes).
//
// Nothing in the SDK deletes on its own: every agent keeps its checkpoint
// blobs (`agents/<hash>/store.db`), its runs, and its `run_events` rows
// forever, so one busy workspace grew to gigabytes within days. This module
// bounds that growth:
//
// - Age: agents not updated within `retentionDays` are deleted whole, via
//   the store's own `agents.delete`, which cascades to runs, run events,
//   and checkpoint blobs.
// - Size: while a workspace store exceeds `maxStoreBytes` (index database
//   plus checkpoint blobs), the oldest eligible agents go first.
// - `persistRunEvents: false` (the default) stops the SDK appending run
//   events at all. This plugin replays history from checkpoints and streams
//   live runs in-process, so the durable event log is pure overhead here;
//   it was most of the index database.
//
// Eligible means: not live in this process (provider-owned sessions protect
// their agent), not marked running, and — rechecked at delete time — still
// not protected. A non-terminal run left by a dead process is settled first
// (`settleOrphanedRun`), which is also what unblocks the SDK delete.
//
// Deleting rows does not shrink `index.db` (SQLite reuses the freelist), so
// after a prune that freed at least 256 MB of index pages, an idle store
// (nothing live in it) is VACUUMed. Stores left with no agents are removed
// whole. Orphan blob directories from interrupted deletes are swept too.
//
// All entry points are fire-and-forget safe: failures are logged and never
// fail a session.
import { DatabaseSync } from "node:sqlite";
import {
  existsSync,
  readdirSync,
  rmSync,
  rmdirSync,
  statSync,
  statfsSync,
} from "node:fs";
import path from "node:path";
import {
  agentStoreDbPathAt,
  closeLocalStore,
  storeInUse,
  isAgentProtected,
  openStoreAt,
  protectedAgentIds,
  settleOrphanedRun,
  withStoreLock,
} from "./local-store.js";
import { planPrune, type RetentionConfig } from "./retention.js";
import type {
  CursorLocalAgentDocument,
  CursorLocalAgentStore,
} from "./cursor-sdk-loader.js";

const MB = 1_000_000;
/** VACUUM only pays off (and is only safe to attempt) past this freelist. */
const MIN_VACUUM_FREELIST_BYTES = 256 * MB;
/** Orphan blob dirs younger than this may belong to a just-created agent. */
const ORPHAN_MIN_AGE_MS = 3_600_000;
const STORE_PRUNE_INTERVAL_MS = 3_600_000;
const GLOBAL_SWEEP_INTERVAL_MS = 24 * 3_600_000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function listAllAgents(
  store: CursorLocalAgentStore,
): Promise<CursorLocalAgentDocument[]> {
  const agents: CursorLocalAgentDocument[] = [];
  let cursor: string | undefined;
  do {
    const page = await store.agents.list({ filter: { cursor, limit: 100 } });
    agents.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return agents;
}

function statBytes(file: string): number {
  try {
    return statSync(file).size;
  } catch {
    return 0;
  }
}

/** index.db plus its WAL sidecars, when present. */
function indexBytes(stateRoot: string): number {
  const index = path.join(stateRoot, "index.db");
  return (
    statBytes(index) + statBytes(`${index}-wal`) + statBytes(`${index}-shm`)
  );
}

function dirBytes(dir: string): number {
  let total = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const entryPath = path.join(current, entry.name);
      try {
        if (entry.isDirectory()) stack.push(entryPath);
        else total += statSync(entryPath).size;
      } catch {
        // Raced with a concurrent delete; the bytes are going away anyway.
      }
    }
  }
  return total;
}

/**
 * Blob directories with no agent row (interrupted deletes). Only named like
 * the SDK's (`agent-<sha256>`) and only past the minimum age, so a directory
 * created by a session opening right now is never swept from under it.
 */
function sweepOrphanBlobs(
  stateRoot: string,
  liveDirNames: ReadonlySet<string>,
  now: number,
): { removed: number; freedBytes: number } {
  const agentsDir = path.join(stateRoot, "agents");
  let names: string[];
  try {
    names = readdirSync(agentsDir);
  } catch {
    return { removed: 0, freedBytes: 0 };
  }
  let removed = 0;
  let freedBytes = 0;
  for (const name of names) {
    if (liveDirNames.has(name) || !/^agent-[0-9a-f]{64}$/.test(name)) continue;
    const dir = path.join(agentsDir, name);
    try {
      if (now - statSync(dir).mtimeMs < ORPHAN_MIN_AGE_MS) continue;
    } catch {
      continue;
    }
    freedBytes += dirBytes(dir);
    rmSync(dir, { recursive: true, force: true });
    removed += 1;
  }
  return { removed, freedBytes };
}

interface IndexStats {
  fileBytes: number;
  freelistBytes: number;
}

/** Read-only freelist probe; undefined when the index cannot be opened. */
function probeIndex(stateRoot: string): IndexStats | undefined {
  const index = path.join(stateRoot, "index.db");
  if (!existsSync(index)) return undefined;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(index, { readOnly: true });
    const pageSize = Number(db.prepare("PRAGMA page_size").get()?.["page_size"] ?? 0);
    const pageCount = Number(db.prepare("PRAGMA page_count").get()?.["page_count"] ?? 0);
    const freelist = Number(
      db.prepare("PRAGMA freelist_count").get()?.["freelist_count"] ?? 0,
    );
    if (pageSize <= 0 || pageCount < 0 || freelist < 0) return undefined;
    return { fileBytes: pageCount * pageSize, freelistBytes: freelist * pageSize };
  } catch {
    return undefined;
  } finally {
    db?.close();
  }
}

/** Free disk bytes for the volume holding `dir`; undefined when unknown. */
function freeDiskBytes(dir: string): number | undefined {
  try {
    const stats = statfsSync(dir);
    return stats.bfree * stats.bsize;
  } catch {
    return undefined;
  }
}

export interface PruneResult {
  prunedAgents: number;
  freedBytes: number;
  orphansRemoved: number;
  vacuumed: boolean;
  storeRemoved: boolean;
  remainingAgents: number;
}

const inFlight = new Map<string, Promise<PruneResult>>();

/** Prune one workspace store, deduped against concurrent prunes of it. */
export function pruneStoreAt(
  stateRoot: string,
  config: RetentionConfig,
): Promise<PruneResult> {
  const pending = inFlight.get(stateRoot);
  if (pending) return pending;
  let run: Promise<PruneResult>;
  run = pruneStoreAtLocked(stateRoot, config).finally(() => {
    if (inFlight.get(stateRoot) === run) inFlight.delete(stateRoot);
  });
  inFlight.set(stateRoot, run);
  return run;
}

async function pruneStoreAtLocked(
  stateRoot: string,
  config: RetentionConfig,
): Promise<PruneResult> {
  const result: PruneResult = {
    prunedAgents: 0,
    freedBytes: 0,
    orphansRemoved: 0,
    vacuumed: false,
    storeRemoved: false,
    remainingAgents: 0,
  };
  // Retention never builds SDK adapters, so the workspaceRef is unused here.
  const store = await openStoreAt(stateRoot, "");
  const agents = await listAllAgents(store);
  const blobSizes = new Map<string, number>();
  for (const agent of agents) {
    blobSizes.set(agent.agentId, statBytes(agentStoreDbPathAt(stateRoot, agent.agentId)));
  }
  const plan = planPrune(
    agents.map((agent) => ({
      agentId: agent.agentId,
      status: agent.status,
      updatedAt: agent.updatedAt,
      blobBytes: blobSizes.get(agent.agentId) ?? 0,
    })),
    {
      now: Date.now(),
      retentionDays: config.retentionDays,
      maxStoreBytes: config.maxStoreBytes,
      indexBytes: indexBytes(stateRoot),
      protectedAgentIds: protectedAgentIds(stateRoot),
    },
  );

  const pruned = new Set<string>();
  for (const agentId of plan) {
    // A session may have opened this agent since the plan was made.
    if (isAgentProtected(stateRoot, agentId)) continue;
    const fresh = await store.agents.get({ agentId }).catch(() => null);
    if (!fresh || fresh.status === "running") continue;
    try {
      await settleOrphanedRun(store, agentId);
      await store.agents.delete({ filter: { agentIds: [agentId] } });
    } catch (error) {
      console.error(
        `cursor-sdk retention: cannot delete agent ${agentId} in ${path.basename(stateRoot)}: ${errorMessage(error)}`,
      );
      continue;
    }
    pruned.add(agentId);
    result.prunedAgents += 1;
    result.freedBytes += blobSizes.get(agentId) ?? 0;
  }

  const remaining = pruned.size > 0 ? await listAllAgents(store) : agents;
  result.remainingAgents = remaining.length;

  const liveDirNames = new Set(
    remaining.map((agent) =>
      path.basename(path.dirname(agentStoreDbPathAt(stateRoot, agent.agentId))),
    ),
  );
  const orphans = sweepOrphanBlobs(stateRoot, liveDirNames, Date.now());
  result.orphansRemoved = orphans.removed;
  result.freedBytes += orphans.freedBytes;

  if (result.remainingAgents === 0 && existsSync(stateRoot)) {
    await withStoreLock(stateRoot, async () => {
      // The snapshot above may predate a first write. Recheck both the
      // database and session ownership before evicting the shared handle.
      if (storeInUse(stateRoot)) return;
      const fresh = await store.agents.list({ filter: { limit: 1 } });
      if (fresh.items.length || storeInUse(stateRoot)) return;
      await closeLocalStore(stateRoot);
      rmSync(stateRoot, { recursive: true, force: true });
      result.storeRemoved = true;
    });
  } else if (result.prunedAgents > 0) {
    result.vacuumed = await vacuumIfWorthwhile(stateRoot);
  }

  if (
    result.prunedAgents > 0 ||
    result.orphansRemoved > 0 ||
    result.storeRemoved ||
    result.vacuumed
  ) {
    console.error(
      `cursor-sdk retention: store ${path.basename(stateRoot)} pruned ${result.prunedAgents} agent(s)` +
        `, freed ~${Math.round(result.freedBytes / MB)} MB` +
        (result.orphansRemoved > 0
          ? `, removed ${result.orphansRemoved} orphan blob dir(s)`
          : "") +
        (result.vacuumed ? ", vacuumed index" : "") +
        (result.storeRemoved ? ", removed empty store" : "") +
        `, ${result.remainingAgents} agent(s) remain`,
    );
  }
  return result;
}

/**
 * Reclaim index freelist pages with VACUUM, but only when the store is idle
 * in this process (disposing a live store would break its sessions), the
 * freelist is worth it, and the volume has room for VACUUM's working copy.
 */
async function vacuumIfWorthwhile(stateRoot: string): Promise<boolean> {
  if (storeInUse(stateRoot)) return false;
  const stats = probeIndex(stateRoot);
  if (!stats) return false;
  if (stats.freelistBytes < MIN_VACUUM_FREELIST_BYTES) return false;
  if (stats.freelistBytes * 4 < stats.fileBytes) return false;
  const free = freeDiskBytes(stateRoot);
  if (free !== undefined && free < stats.fileBytes + 64 * MB) return false;
  let vacuumed = false;
  await withStoreLock(stateRoot, async () => {
    if (storeInUse(stateRoot)) return;
    await closeLocalStore(stateRoot);
    const db = new DatabaseSync(path.join(stateRoot, "index.db"));
    try {
      db.exec("PRAGMA busy_timeout = 1000");
      db.exec("VACUUM");
      vacuumed = true;
    } catch (error) {
      console.error(
        `cursor-sdk retention: VACUUM of ${path.basename(stateRoot)} skipped/failed: ${errorMessage(error)}`,
      );
    } finally {
      db.close();
    }
  });
  return vacuumed;
}

export interface SweepResult {
  stores: number;
  prunedAgents: number;
  freedBytes: number;
  orphansRemoved: number;
}

/**
 * Prune every workspace store under `<paseoPluginRoot>/sqlite`, sequentially.
 * Stores without an index are empty shells from failed opens; those go.
 * One bad store never stops the sweep.
 */
export async function pruneAllStores(
  paseoPluginRoot: string,
  config: RetentionConfig,
): Promise<SweepResult> {
  const result: SweepResult = {
    stores: 0,
    prunedAgents: 0,
    freedBytes: 0,
    orphansRemoved: 0,
  };
  const sqliteDir = path.join(paseoPluginRoot, "sqlite");
  let entries;
  try {
    entries = readdirSync(sqliteDir, { withFileTypes: true });
  } catch {
    return result;
  }
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const stateRoot = path.join(sqliteDir, entry.name);
    if (!existsSync(path.join(stateRoot, "index.db"))) {
      try {
        if (readdirSync(stateRoot).length === 0) rmdirSync(stateRoot);
      } catch {
        // Raced with a concurrent open; the next sweep retries.
      }
      continue;
    }
    try {
      const pruned = await pruneStoreAt(stateRoot, config);
      result.stores += 1;
      result.prunedAgents += pruned.prunedAgents;
      result.freedBytes += pruned.freedBytes;
      result.orphansRemoved += pruned.orphansRemoved;
    } catch (error) {
      console.error(
        `cursor-sdk retention: sweep of store ${entry.name} failed: ${errorMessage(error)}`,
      );
    }
  }
  return result;
}

export type RetentionConfigResolver = () => Promise<RetentionConfig>;

const lastStorePruneAt = new Map<string, number>();

/**
 * Fire-and-forget prune of one store, at most once an hour per store.
 * Called on every store open; the throttle check runs before any config
 * resolution so the common case costs a map lookup.
 */
export function scheduleStorePrune(
  stateRoot: string,
  resolveConfig: RetentionConfigResolver,
): void {
  const now = Date.now();
  if (now - (lastStorePruneAt.get(stateRoot) ?? 0) < STORE_PRUNE_INTERVAL_MS) return;
  lastStorePruneAt.set(stateRoot, now);
  void (async () => {
    await pruneStoreAt(stateRoot, await resolveConfig());
  })().catch((error: unknown) => {
    console.error(
      `cursor-sdk retention: prune of ${path.basename(stateRoot)} failed: ${errorMessage(error)}`,
    );
  });
}

let globalSweepStarted = false;

/**
 * Sweep every store once at startup and then daily. Idempotent per process:
 * the first provider connect arms it, later connects are no-ops.
 */
export function scheduleGlobalSweep(
  paseoPluginRoot: string,
  resolveConfig: RetentionConfigResolver,
): void {
  if (globalSweepStarted) return;
  globalSweepStarted = true;
  const sweep = (): void => {
    void (async () => {
      await pruneAllStores(paseoPluginRoot, await resolveConfig());
    })().catch((error: unknown) => {
      console.error(
        `cursor-sdk retention: global sweep failed: ${errorMessage(error)}`,
      );
    });
  };
  // Delayed first sweep: on a fresh process the protection registry is
  // empty while the daemon is still reopening its sessions, and those
  // agents must be protected before any deletion is planned.
  const first = setTimeout(sweep, 60_000);
  first.unref?.();
  const timer = setInterval(sweep, GLOBAL_SWEEP_INTERVAL_MS);
  timer.unref?.();
}
