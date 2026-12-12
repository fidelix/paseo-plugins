// Retention policy for the Cursor SDK local store (see local-store.ts and
// retention-run.ts for the executor). Kept free of sibling imports so the
// unit tests can load it directly under node --test type-stripping, like
// the other pure modules in this directory.
export interface StoredRetentionSettings {
  storeRetentionDays?: number;
  storeMaxMb?: number;
  persistRunEvents?: boolean;
}

export interface RetentionConfig {
  /** Delete agents untouched for this many days. 0 disables age pruning. */
  retentionDays: number;
  /**
   * Per-workspace cap on index database + checkpoint blob bytes; the oldest
   * eligible agents are deleted until the store fits. 0 disables the cap.
   */
  maxStoreBytes: number;
  /** Forwarded to the SDK store; false stops `run_events` growth. */
  persistRunEvents: boolean;
}

export const DEFAULT_RETENTION_DAYS = 30;
export const DEFAULT_STORE_MAX_MB = 4096;
const MB = 1_000_000;
const DAY_MS = 86_400_000;

export const DEFAULT_RETENTION_CONFIG: RetentionConfig = {
  retentionDays: DEFAULT_RETENTION_DAYS,
  maxStoreBytes: DEFAULT_STORE_MAX_MB * MB,
  persistRunEvents: false,
};

/** Integer in [min, max], or undefined for anything else. */
function boundedInt(raw: unknown, min: number, max: number): number | undefined {
  if (typeof raw !== "number" || !Number.isInteger(raw)) return undefined;
  return raw >= min && raw <= max ? raw : undefined;
}

function envInt(
  env: NodeJS.ProcessEnv,
  key: string,
  max: number,
): number | undefined {
  const raw = env[key]?.trim();
  if (raw === undefined || !/^\d+$/.test(raw)) return undefined;
  return boundedInt(Number(raw), 0, max);
}

function envBool(
  env: NodeJS.ProcessEnv,
  key: string,
): boolean | undefined {
  const raw = env[key]?.trim().toLowerCase();
  if (raw === "0" || raw === "false") return false;
  if (raw === "1" || raw === "true") return true;
  return undefined;
}

/**
 * Effective retention config: daemon env (`CURSOR_SDK_STORE_RETENTION_DAYS`,
 * `CURSOR_SDK_STORE_MAX_MB`, `CURSOR_SDK_PERSIST_RUN_EVENTS`) wins over the
 * plugin settings, which win over the defaults. Invalid values are ignored.
 */
export function resolveRetentionConfig(
  stored: StoredRetentionSettings | undefined,
  env: NodeJS.ProcessEnv = process.env,
): RetentionConfig {
  const retentionDays =
    envInt(env, "CURSOR_SDK_STORE_RETENTION_DAYS", 3650) ??
    boundedInt(stored?.storeRetentionDays, 0, 3650) ??
    DEFAULT_RETENTION_CONFIG.retentionDays;
  const storedMaxMb = boundedInt(stored?.storeMaxMb, 0, 10_000_000);
  const maxMb =
    envInt(env, "CURSOR_SDK_STORE_MAX_MB", 10_000_000) ??
    storedMaxMb ??
    DEFAULT_STORE_MAX_MB;
  const persistRunEvents =
    envBool(env, "CURSOR_SDK_PERSIST_RUN_EVENTS") ??
    (typeof stored?.persistRunEvents === "boolean"
      ? stored.persistRunEvents
      : DEFAULT_RETENTION_CONFIG.persistRunEvents);
  return {
    retentionDays,
    maxStoreBytes: maxMb * MB,
    persistRunEvents,
  };
}

export interface PrunableAgent {
  agentId: string;
  status: string;
  updatedAt: number;
  /** Checkpoint blob bytes on disk; 0 when the agent never checkpointed. */
  blobBytes: number;
}

function oldestFirst(a: PrunableAgent, b: PrunableAgent): number {
  return a.updatedAt - b.updatedAt || a.agentId.localeCompare(b.agentId);
}

/**
 * Which agents to delete, oldest first: everything eligible past the age
 * cutoff, plus (when the store is over its byte cap) the oldest eligible
 * agents until `indexBytes + blobBytes` fits — or nothing eligible remains.
 */
export function planPrune(
  agents: readonly PrunableAgent[],
  opts: {
    now: number;
    retentionDays: number;
    maxStoreBytes: number;
    indexBytes: number;
    protectedAgentIds?: ReadonlySet<string>;
  },
): string[] {
  const eligible = agents.filter(
    (agent) =>
      agent.status !== "running" &&
      !(opts.protectedAgentIds?.has(agent.agentId) ?? false),
  );
  const doomed = new Map<string, PrunableAgent>();
  if (opts.retentionDays > 0) {
    const cutoff = opts.now - opts.retentionDays * DAY_MS;
    for (const agent of eligible) {
      if (agent.updatedAt < cutoff) doomed.set(agent.agentId, agent);
    }
  }
  if (opts.maxStoreBytes > 0) {
    let total =
      opts.indexBytes + agents.reduce((sum, agent) => sum + agent.blobBytes, 0);
    for (const agent of [...eligible].sort(oldestFirst)) {
      if (total <= opts.maxStoreBytes) break;
      if (!doomed.has(agent.agentId)) doomed.set(agent.agentId, agent);
      total -= agent.blobBytes;
    }
  }
  return [...doomed.values()].sort(oldestFirst).map((agent) => agent.agentId);
}
