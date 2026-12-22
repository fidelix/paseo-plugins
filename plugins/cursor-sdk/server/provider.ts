import { homedir } from "node:os";
import path from "node:path";
import type {
  ProviderCatalog,
  ProviderConfigChanges,
  ProviderEvent,
  ProviderInput,
  ProviderMcpServerConfig,
  ProviderModel,
  ProviderPersistence,
  ProviderPrompt,
  ProviderSessionConfig,
} from "@getpaseo/plugin/server/provider";
import type { RecoverySession } from "./provider-worker-protocol.js";
import type { PluginSettings } from "@getpaseo/plugin/server";
import type { cursorSettings } from "../shared/settings.js";

export type CursorPluginSettings = PluginSettings<
  (typeof cursorSettings)["schema"]
>;

import { z } from "zod";
import { loadCursorSdk } from "./cursor-sdk-loader.js";
import type { CursorLocalAgentStore } from "./cursor-sdk-loader.js";
import { trackCursorBackgroundWork, type BackgroundWorkUpdate } from "./background-work.js";
import {
  agentStoreDbPath,
  openLocalStore,
  protectAgent,
  withSessionOpening,
  releaseAgent,
  settleOrphanedRun,
  sqliteStateRoot,
} from "./local-store.js";
import {
  DEFAULT_RETENTION_CONFIG,
  resolveRetentionConfig,
  type RetentionConfig,
} from "./retention.js";
import {
  scheduleGlobalSweep,
  scheduleStorePrune,
} from "./retention-run.js";
import { readCursorHistory } from "./history.js";
import { renderAttachmentAsText } from "./prompt-attachments.js";
import {
  beginTurnDiagnostics,
  describeError,
  type TurnDiagnostics,
  type TurnOutcome,
} from "./diagnostics.js";
import type {
  CursorAgent,
  CursorAgentUsage,
  CursorConnectionState,
  CursorInteractionUpdate,
  CursorModelListItem,
  CursorRun,
  CursorTokenUsage,
  CursorSDKMessage,
  CursorTaskUpdate,
} from "./cursor-sdk-types.js";
import type {
  ProviderTimelineItem,
  ProviderUsage,
} from "@getpaseo/plugin/server/provider";
import {
  discoverCursorSlashCatalog,
  fallbackSlashCatalog,
  mergeRemoteSlashEntries,
  renderSlashPrompt,
  toProviderCommands,
  type CursorSlashEntry,
} from "./cursor-commands.js";
import {
  createRemoteCommandSource,
  insideGitRepo,
  resolveRemoteCredentials,
  toRemoteSlashEntries,
  type RemoteCommandCredentials,
} from "./cursor-remote-commands.js";
import {
  applySettings,
  CURSOR_MODES,
  DEFAULT_CURSOR_MODE,
  DEFAULT_CURSOR_MODEL,
  describeTaskArgs,
  describeTaskResult,
  findRawModel,
  isAutoReviewMode,
  codeModeAllowed,
  newId,
  publishableConfig,
  resolveCursorMode,
  resolveCursorModelParams,
  resolveCursorTools,
  resolveThinkingParam,
  selectedThinkingOption,
  stepToSDKMessage,
  taskArgsOf,
  taskUpdateToolCall,
  usesPaseoDelegation,
  toJsonValue,
  toMcpServers,
  toProviderError,
  toProviderModels,
  toTimelineItem,
  toUsage,
  toUsageWithCost,
} from "./mapping.js";
import { TurnDelivery, addUsage } from "./turn-delivery.js";
import { checkpointBlobId, readAgentContextWindow } from "./context-window.js";
import { cancelRun } from "./run-cancel.js";
import { sessionResourceProviderOptions } from "./session-env.js";
import { codeModeKey, createCodeMode, scriptableServers, type CodeMode, type CodeModeTurn } from "./code-mode.js";
import {
  normalizeSystemPrompt,
  prependSystemPrompt,
  stripInjectedSystemPrompt,
} from "./system-prompt.js";
import {
  classifyCursorError,
  DEFAULT_RETRY_POLICY,
  isCapacityError,
  isInterruptedTurn,
  retryDelayFor,
  sleep,
  type ClassifiedError,
  type RetryPolicy,
} from "./retry.js";

const CAPABILITIES = [
  "prompt.message",
  "prompt.image",
  "prompt.command",
  "prompt.steer",
  "session.configure",
  "session.list",
  "session.persistence",
  "session.archive",
  "session.unarchive",
  "session.revert.conversation",
  "session.subsession",
  "permission",
  // Advertises exact-MCP-preapproval support: `session.open` with a
  // toolPolicy requires this capability (see requiredProviderCapabilities in
  // @getpaseo/plugin). Honoring means MCP-only tools:["mcp"] — the SDK has
  // no per-server/per-tool gating. Without this, the daemon rejects
  // toolPolicy sessions before they reach openSession.
  "permission.tool_policy",
] as const;
const CAN_STOP_RUNTIME = "session.can_stop_runtime";

const persistenceSchema = z
  .object({
    version: z.literal(1),
    data: z.object({ agentId: z.string().min(1) }),
  })
  .strict();

interface SessionState {
  backgroundWork?: ReturnType<typeof trackCursorBackgroundWork>;
  id: string;
  config: ProviderSessionConfig;
  model?: string;
  settings: Record<string, unknown>;
  models: ProviderModel[];
  /** Raw SDK catalog entries, for variant/parameter resolution (params/fast). */
  rawModels: CursorModelListItem[];
  /** Per-model stored thinking param values: raw model id -> param value. */
  thinkingSelections: Record<string, string>;
  agent: CursorAgent | null;
  /** `autoReview` the live runtime was built with; the SDK fixes it per runtime. */
  runtimeAutoReview: boolean;
  /** MCP connections behind `run_code`, kept while the session's remote servers stay the same. */
  codeMode?: CodeMode;
  activeTurnId: string | null;
  activeRun: CursorRun | null;
  closed: boolean;
  /** AbortController for the active turn's retry wait; aborted on interrupt/close. */
  turnAbort: AbortController | null;
  /**
   * Background `run.cancel()` from the last interrupted turn. A replacement
   * prompt waits for it briefly so the SDK never sees two live runs on the
   * same agent, without letting a hung cancel stall the new turn.
   */
  cancelPending: Promise<void> | null;
  /**
   * In-flight `Agent.send`. An interrupt can land before the SDK returns the
   * run object; waiting for this is the only way to learn what to cancel.
   */
  sendPending: Promise<CursorRun> | null;
  /** Monotonic turn counter feeding message ids and revert tokens. */
  turnSeq: number;
  /** user_message timeline ids in order, for revert targeting. */
  userMessageIds: string[];
  /** Child session per SDK `task` call id in the active turn. */
  taskChildren: Map<string, string>;
  /** Subagent updates that arrived before their `task` tool call opened the child. */
  pendingTaskUpdates: Map<string, CursorTaskUpdate[]>;
  /** Slash skills and commands discovered for this session's cwd. */
  slashCatalog: Map<string, CursorSlashEntry>;
  /** Diagnostics for the active turn; cancel paths note their reason here. */
  turnDiag: TurnDiagnostics | null;
  onTransportRetry?: () => void;
  /** `/compact` turn and its timeline item. */
  compaction: CompactionState | null;
  /** Summarization Cursor started on its own inside a regular turn. */
  autoCompaction: CompactionState | null;
  /** Transport outage in progress, with its delayed "still reconnecting" notice. */
  reconnect: { turnId: string; warned: boolean; timer: ReturnType<typeof setTimeout> } | null;
  /** Window size from the last checkpoint read, for mid-turn fill updates. */
  contextMaxTokens: number | null;
  /**
   * Paseo's additive system instructions waiting to ride on the first user
   * message of a fresh conversation. Cleared once Cursor accepts a turn.
   */
  pendingSystemPrompt: string | null;
  /**
   * Agent id this session currently protects from retention (see
   * local-store.ts protectAgent), or null when unprotected. Set before a
   * resume so retention cannot delete the agent mid-open.
   */
  protectedAgentId: string | null;
}

interface CompactionState {
  turnId: string;
  itemId: string | null;
  completed: boolean;
}

interface ChildState {
  id: string;
  parentSessionId: string;
  toolCallId: string | null;
  description: string | null;
  subAgentType: string | null;
  status: "running" | "completed" | "failed";
  items: number;
  /** Streaming assistant text / reasoning segment; reset when a tool call starts. */
  text: { id: string; value: string } | null;
  reasoning: { id: string; value: string } | null;
  /** Timeline item id per nested tool call id. */
  tools: Map<string, string>;
}

/** Bounds on subagent updates buffered before the child session exists. */
const MAX_PENDING_TASK_CALLS = 16;
const MAX_PENDING_TASK_UPDATES = 256;
const RECONNECT_NOTICE_DELAY_MS = 20_000;

interface ProviderOptions {
  onBackgroundWork?: (update: BackgroundWorkUpdate) => void;
  retry?: Partial<RetryPolicy>;
  settings?: CursorPluginSettings;
}

function readProcessApiKey(): string | undefined {
  const fromProcess = process.env["CURSOR_API_KEY"];
  return fromProcess && fromProcess.length > 0 ? fromProcess : undefined;
}

async function readStoredApiKey(
  settings: CursorPluginSettings | undefined,
): Promise<string | undefined> {
  if (!settings) return undefined;
  try {
    const state = await settings.read();
    if (state.status !== "ready") return undefined;
    const key = state.values.apiKey;
    return key && key.length > 0 ? key : undefined;
  } catch {
    return undefined;
  }
}

function storeRoot(config: Pick<ProviderSessionConfig, "env">): string {
  const base =
    config.env["CURSOR_SDK_STATE_ROOT"] ||
    process.env["CURSOR_SDK_STATE_ROOT"] ||
    path.join(homedir(), ".cursor", "sdk");
  return path.join(base, "paseo-plugin");
}

/** State root of a session's workspace store (see local-store.ts). */
function stateRootFor(
  config: Pick<ProviderSessionConfig, "env" | "cwd">,
): string {
  return sqliteStateRoot(storeRoot(config), config.cwd);
}

/** SQLite files sized in the diagnostics record of a turn that ends badly. */
function diagnosticStoreFiles(
  state: SessionState,
): Record<string, string> | undefined {
  const agentId = state.agent?.agentId;
  if (!agentId) return undefined;
  const root = storeRoot(state.config);
  return {
    agentStore: agentStoreDbPath(root, state.config.cwd, agentId),
    index: path.join(sqliteStateRoot(root, state.config.cwd), "index.db"),
  };
}

function promptText(
  prompt: ProviderPrompt,
  catalog: Map<string, CursorSlashEntry>,
): {
  text: string;
  images: Array<{ data: string; mimeType: string }>;
} {
  if (prompt.input.type === "command") {
    const entry = catalog.get(prompt.input.name);
    if (!entry) throw new Error(`Unknown Cursor command: ${prompt.input.name}`);
    return {
      text: renderSlashPrompt(entry, prompt.input.arguments),
      images: [],
    };
  }
  const text: string[] = [];
  const images: Array<{ data: string; mimeType: string }> = [];
  for (const part of prompt.input.content) {
    if (part.type === "text") text.push(part.text);
    else if (part.type === "image")
      images.push({ data: part.data, mimeType: part.mimeType });
    else text.push(renderAttachmentAsText(part));
  }
  return { text: text.join("\n"), images };
}

/**
 * `/compact` as the built-in command, or typed as the whole message (Paseo
 * sends it as text when the slash menu is not used).
 */
function isCompactPrompt(
  prompt: ProviderPrompt,
  catalog: Map<string, CursorSlashEntry>,
): boolean {
  if (prompt.input.type === "command") {
    return (
      prompt.input.name === "compact" &&
      catalog.get("compact")?.kind === "builtin"
    );
  }
  const parts = prompt.input.content;
  return (
    parts.length === 1 &&
    parts[0]?.type === "text" &&
    parts[0].text.trim() === "/compact"
  );
}

function promptLabel(prompt: ProviderPrompt): string {
  if (prompt.input.type === "command") {
    const args = prompt.input.arguments.trim();
    return args ? `/${prompt.input.name} ${args}` : `/${prompt.input.name}`;
  }
  return promptText(prompt, new Map()).text;
}

export function createCursorProvider(options: ProviderOptions = {}): {
  id: string;
  label: string;
  description: string;
  icon: string;
  connect: (request: {
    versions: readonly number[];
    capabilities: readonly string[];
  }, recovery?: RecoverySession[]) => Promise<{
    version: number;
    capabilities: readonly string[];
    send: (input: ProviderInput) => Promise<void>;
    onEvent: (listener: (event: ProviderEvent) => void) => () => void;
    close: () => Promise<void>;
  }>;
} {
  const retry: RetryPolicy = { ...DEFAULT_RETRY_POLICY, ...options.retry };
  const settings = options.settings;
  // Catalog cache lives at provider scope (not per connection) so a key
  // saved in the settings UI invalidates the keyless fallback everywhere.
  // Subscribe once per provider, not per connection.
  // Retention config cache at provider scope, like the catalog: settings
  // reads cross into the daemon in worker mode, and store opens are frequent.
  // A settings change invalidates it via the same subscription below.
  let retentionCache: { at: number; config: RetentionConfig } | null = null;
  async function readRetentionConfig(): Promise<RetentionConfig> {
    if (retentionCache && Date.now() - retentionCache.at < 60_000) {
      return retentionCache.config;
    }
    let stored: Parameters<typeof resolveRetentionConfig>[0];
    try {
      const state = settings ? await settings.read() : undefined;
      if (state?.status === "ready") stored = state.values;
    } catch {
      // Fall through to env + defaults in resolveRetentionConfig.
    }
    const config = resolveRetentionConfig(stored);
    retentionCache = { at: Date.now(), config };
    return config;
  }
  // Read before every send, so cached like retention and dropped on change.
  let codeModeSetting: Promise<boolean | undefined> | null = null;
  function readCodeModeSetting(): Promise<boolean | undefined> {
    if (!codeModeSetting) {
      const reading = (async () => {
        const state = settings ? await settings.read() : undefined;
        return state?.status === "ready" ? state.values.codeMode : undefined;
      })();
      codeModeSetting = reading;
      reading.catch(() => {
        if (codeModeSetting === reading) codeModeSetting = null;
      });
    }
    return codeModeSetting.catch(() => undefined);
  }
  let settingsUnsubscribe: (() => void) | null = null;
  function watchSettings(): void {
    if (settingsUnsubscribe || !settings) return;
    settingsUnsubscribe = settings.subscribe(() => {
      discoveredModels = null;
      retentionCache = null;
      codeModeSetting = null;
    });
  }
  function unwatchSettings(): void {
    settingsUnsubscribe?.();
    settingsUnsubscribe = null;
    codeModeSetting = null;
  }
  let discoveredModels: {
    models: ProviderModel[];
    raw: CursorModelListItem[];
  } | null = null;
  return {
    id: "cursor-sdk",
    label: "Cursor SDK",
    description:
      "Cursor coding agent via the official Cursor SDK (local runtime)",
    icon: "icon.svg",
    async connect(request, recovery = []) {
      if (!request.versions.includes(1)) {
        throw new Error("Provider protocol version 1 is required");
      }
      // Auth resolution is async (host-scoped settings); warn instead of
      // failing here so sessions can still open once a key is saved. Note
      // the SDK also falls back to a stored Cursor.auth.login() key on its
      // own, which this check cannot see — absence of a warning is not a
      // guarantee, and presence of one is not fatal if login exists.
      void readStoredApiKey(settings).then((key) => {
        if (!key) {
          console.error(
            "cursor-sdk provider: no API key in plugin settings; save one in the Cursor settings screen, sign in there, or export CURSOR_API_KEY",
          );
        }
      });
      watchSettings();
      // Bound local store growth: sweep every workspace store once now and
      // daily after (idempotent per process; see server/retention.ts). The
      // default root is the daemon-env one; per-agent store roots are pruned
      // from openStore instead.
      scheduleGlobalSweep(storeRoot({ env: {} }), readRetentionConfig);
      const catalogStore = {
        read: () => discoveredModels,
        write: (models: ProviderModel[], raw: CursorModelListItem[]) =>
          (discoveredModels = { models, raw }),
        clear: () => {
          discoveredModels = null;
        },
      };
      const connection = createConnection(
        retry,
        settings,
        catalogStore,
        request.capabilities.includes(CAN_STOP_RUNTIME),
        options.onBackgroundWork,
        readRetentionConfig,
        readCodeModeSetting,
        recovery,
      );
      const originalClose = connection.close.bind(connection);
      return {
        ...connection,
        close: async () => {
          // Last connection out stops watching; a fresh connect re-subscribes.
          unwatchSettings();
          await originalClose();
        },
      };
    },
  };
}

function createConnection(
  retry: RetryPolicy,
  settings: CursorPluginSettings | undefined,
  invalidateCatalog: {
    read: () => { models: ProviderModel[]; raw: CursorModelListItem[] } | null;
    write: (
      models: ProviderModel[],
      raw: CursorModelListItem[],
    ) => { models: ProviderModel[]; raw: CursorModelListItem[] };
    clear: () => void;
  },
  supportsRuntimeVeto: boolean,
  onBackgroundWork: ProviderOptions["onBackgroundWork"],
  resolveRetention: () => Promise<RetentionConfig>,
  readCodeModeSetting: () => Promise<boolean | undefined>,
  recovery: RecoverySession[],
): {
  version: number;
  capabilities: readonly string[];
  send: (input: ProviderInput) => Promise<void>;
  onEvent: (listener: (event: ProviderEvent) => void) => () => void;
  close: () => Promise<void>;
} {
  const sessions = new Map<string, SessionState>();
  const capabilities = supportsRuntimeVeto ? [...CAPABILITIES, CAN_STOP_RUNTIME] : [...CAPABILITIES];
  /** Provider-owned child sessions keyed by child session id. */
  const children = new Map<string, ChildState>();
  const listeners = new Set<(event: ProviderEvent) => void>();
  let closed = false;
  /** Last catalog failure logged, so a broken key does not spam every refresh. */
  let lastCatalogError: string | null = null;
  /** In-flight `Cursor.models.list` per API key (see fetchCatalog). */
  const catalogFetches = new Map<
    string,
    Promise<{ models: ProviderModel[]; raw: CursorModelListItem[] }>
  >();
  /** When the last catalog fetch failed; fetches pause for CATALOG_RETRY_MS after. */
  let catalogFailedAt = 0;
  const remoteCommands = createRemoteCommandSource();
  /** Last team/Cursor command failure logged, same dedup as lastCatalogError. */
  let lastRemoteCommandError: string | null = null;

  // Reserve idle agents against retention before the startup sweep. Only a new
  // operation needing the runtime pays for Agent.resume, never a catalog poll.
  const dormant = new Map<string, RecoverySession>();
  const restoring = new Map<string, { ready: Promise<void>; interrupted: boolean }>();
  for (const saved of recovery) {
    const { config, persistence, sessionId } = saved.open;
    const { agentId } = persistenceSchema.parse(persistence).data;
    protectAgent(stateRootFor(config), agentId);
    dormant.set(sessionId, saved);
  }

  function forget(id: string): void {
    const saved = dormant.get(id);
    if (!saved) return;
    dormant.delete(id);
    releaseAgent(stateRootFor(saved.open.config), persistenceSchema.parse(saved.open.persistence).data.agentId);
  }

  function emit(event: ProviderEvent): void {
    if (closed) return;
    // The daemon still owns the original binding. Do not publish a second
    // open/ready or unsolicited history during the internal reopen.
    if ("sessionId" in event && restoring.has(event.sessionId) &&
        event.type !== "session.can_stop_runtime") return;
    for (const listener of listeners) listener(event);
  }

  function session(id: string): SessionState {
    const found = sessions.get(id);
    if (!found) throw new Error(`Unknown Cursor session: ${id}`);
    return found;
  }

  /**
   * SQLite store for a workspace (see local-store.ts), with the retention
   * config applied: `persistRunEvents` is set on the shared store before
   * the SDK builds adapters from it, and the store is scheduled for pruning
   * (throttled inside scheduleStorePrune).
   */
  async function openStore(
    config: Pick<ProviderSessionConfig, "env" | "cwd">,
  ): Promise<CursorLocalAgentStore> {
    const root = storeRoot(config);
    const retention = await resolveRetention().catch(
      () => DEFAULT_RETENTION_CONFIG,
    );
    try {
      const store = await openLocalStore(root, config.cwd, {
        persistRunEvents: retention.persistRunEvents,
      });
      scheduleStorePrune(sqliteStateRoot(root, config.cwd), resolveRetention);
      return store;
    } catch (error) {
      throw new Error(
        `Cursor local store is unusable at ${sqliteStateRoot(root, config.cwd)}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Retention must never delete an agent with a live runtime here (see
   * local-store.ts protectAgent). `protectedAgentId` tracks the one agent
   * this session holds protection for, so re-protecting the same runtime
   * (review-mode reopen, pre-resume protect) never double-counts, and
   * closeAgent releases exactly what was taken.
   */
  function protectSessionAgent(state: SessionState): void {
    const agentId = state.agent?.agentId;
    if (!agentId || state.protectedAgentId === agentId) return;
    if (state.protectedAgentId) {
      releaseAgent(stateRootFor(state.config), state.protectedAgentId);
    }
    protectAgent(stateRootFor(state.config), agentId);
    state.protectedAgentId = agentId;
  }

  /**
   * Settle the active turn immediately: clear the turn bookkeeping, abort the
   * retry wait, emit `canceled`, and cancel the SDK run in the background.
   * The daemon settles its run on the event, so this must never wait for the
   * SDK cancel (which can hang on a stalled backend) — that wait used to blow
   * the daemon's 2s interrupt budget and surface as "cancellation was not
   * acknowledged".
   */
  function cancelActiveTurn(
    state: SessionState,
    emitCanceled: boolean,
    reason: string,
  ): void {
    const turnId = state.activeTurnId;
    const run = state.activeRun;
    if (turnId)
      state.turnDiag?.note("cancel", { reason, hadRun: run !== null });
    state.activeTurnId = null;
    state.activeRun = null;
    state.turnAbort?.abort();
    state.turnAbort = null;
    if (run) {
      state.cancelPending = cancelRun(run);
    } else if (state.sendPending) {
      // Interrupted before the SDK returned the run object. Wait for it in the
      // background, then cancel whatever it produced.
      state.cancelPending = state.sendPending.then(cancelRun, () => undefined);
    }
    clearReconnect(state);
    finishTasks(state, "failed");
    if (emitCanceled && turnId) {
      emit({
        type: "session.turn",
        sessionId: state.id,
        turnId,
        state: "canceled",
      });
    }
  }

  /** Raw catalog id for a model reference (follows aliases); falls back to the reference. */
  function canonicalKey(
    rawModels: CursorModelListItem[],
    modelId: string | undefined,
  ): string {
    if (!modelId) return "default";
    return (
      rawModels.find(
        (item) => item.id === modelId || item.aliases?.includes(modelId),
      )?.id ?? modelId
    );
  }

  interface StoredAgentInfo {
    agentId: string;
    name?: string;
    summary?: string;
    lastModified?: number;
    cwd?: string;
  }

  function safeCwd(): string {
    try {
      return process.cwd();
    } catch {
      return "";
    }
  }

  /**
   * Sessions list: live connections first, then persisted local agents from
   * Agent.list merged in. Live sessions win on persistence agentId so a
   * resumed runtime is never duplicated by its own stored record.
   *
   * Agent.list is a key-only store read (no inference). Failures fall back
   * to live-only rather than failing the request: the daemon still gets a
   * usable session list when the store is unreadable.
   */
  async function listSessions(input: {
    query?: string;
    cwd?: string;
    limit?: number;
  }): Promise<
    Array<{
      persistence: ProviderPersistence;
      cwd: string;
      title?: string;
      description?: string;
      updatedAt?: string;
    }>
  > {
    const query = input.query?.trim().toLowerCase() || undefined;
    const matches = (text: string | undefined): boolean => {
      if (!query) return true;
      return (text ?? "").toLowerCase().includes(query);
    };
    const seen = new Set<string>();
    const out: Array<{
      persistence: ProviderPersistence;
      cwd: string;
      title?: string;
      description?: string;
      updatedAt?: string;
    }> = [];
    for (const state of sessions.values()) {
      if (input.cwd && state.config.cwd !== input.cwd) continue;
      const agentId = state.agent?.agentId ?? state.id;
      seen.add(agentId);
      const title = state.config.title;
      if (!matches(title) && !matches(agentId)) continue;
      out.push({
        persistence: { version: 1, data: { agentId } },
        cwd: state.config.cwd,
        ...(title ? { title } : {}),
      });
    }
    if (input.limit !== undefined && out.length >= input.limit)
      return out.slice(0, input.limit);
    try {
      const { Agent } = loadCursorSdk();
      // The daemon fans this request out per provider AND per cwd (the
      // import dialog sends request.cwd), so the common case is a single
      // exact-cwd query. Without input.cwd, fall back to live-known cwds plus
      // the process cwd: an unfiltered Agent.list call only returns
      // store-wide records when the backend supports it, and the local store
      // requires an exact cwd match (it returns none otherwise).
      const cwds = input.cwd
        ? [input.cwd]
        : [
            ...new Set([
              ...[...sessions.values()].map((state) => state.config.cwd),
              safeCwd(),
            ]),
          ];
      // Agent.list is untyped on the loader (loader/types pattern only, no
      // static SDK imports), so cast to the structural list surface here.
      // Signature verified against agent.d.ts ListAgentsOptions/list return.
      const listable = Agent as unknown as {
        list(options?: Record<string, unknown>): Promise<{
          items: StoredAgentInfo[];
          nextCursor?: string;
        }>;
      };
      const listed = (
        await Promise.all(
          cwds.map((cwd) =>
            openStore({ env: {}, cwd })
              .then((store) => listable.list({ runtime: "local", cwd, store }))
              .catch(() => ({ items: [] as StoredAgentInfo[] })),
          ),
        )
      ).flatMap((result) => result.items ?? []);
      const stored = [...listed].sort(
        (a, b) => (b.lastModified ?? 0) - (a.lastModified ?? 0),
      );
      for (const item of stored) {
        if (seen.has(item.agentId)) continue;
        seen.add(item.agentId);
        const cwd = item.cwd ?? input.cwd ?? process.cwd();
        if (input.cwd && cwd !== input.cwd) continue;
        const title =
          item.name && item.name !== "New Agent" ? item.name : undefined;
        if (!matches(title) && !matches(item.summary) && !matches(item.agentId))
          continue;
        out.push({
          persistence: { version: 1, data: { agentId: item.agentId } },
          cwd,
          ...(title ? { title } : {}),
          ...(item.summary ? { description: item.summary } : {}),
          ...(typeof item.lastModified === "number"
            ? { updatedAt: new Date(item.lastModified).toISOString() }
            : {}),
        });
        if (input.limit !== undefined && out.length >= input.limit) break;
      }
    } catch {
      // Store read failures fall back to the live-only list above.
    }
    return out;
  }

  async function readKey(
    config: ProviderSessionConfig,
  ): Promise<string | undefined> {
    // Explicit overrides only. When nothing is configured, callers omit
    // apiKey so the SDK falls back to CURSOR_API_KEY / stored login itself.
    // (Daemon process env is NOT read here: explicit empty env would bypass
    // the SDK fallback, and the daemon env belongs to the daemon host, not
    // the provider session.)
    const fromEnv = config.env["CURSOR_API_KEY"];
    if (fromEnv && fromEnv.length > 0) return fromEnv;
    return readStoredApiKey(settings);
  }

  function readCache(): {
    models: ProviderModel[];
    raw: CursorModelListItem[];
  } | null {
    return invalidateCatalog.read();
  }

  function writeCache(
    models: ProviderModel[],
    raw: CursorModelListItem[],
  ): { models: ProviderModel[]; raw: CursorModelListItem[] } {
    return invalidateCatalog.write(models, raw);
  }

  /**
   * One `Cursor.models.list` call per key at a time. Cursor rate-limits the
   * endpoint (30/min), and a daemon restart reopens every agent at once: one
   * call per session open used to trip the limit and fail the opens.
   */
  function fetchCatalog(
    apiKey: string | undefined,
  ): Promise<{ models: ProviderModel[]; raw: CursorModelListItem[] }> {
    const key = apiKey ?? "";
    let pending = catalogFetches.get(key);
    if (!pending) {
      const { Cursor } = loadCursorSdk();
      pending = (
        Cursor.models.list(apiKey ? { apiKey } : {}) as Promise<
          CursorModelListItem[]
        >
      )
        .then((raw) => {
          catalogFailedAt = 0;
          lastCatalogError = null;
          return writeCache(toProviderModels(raw), raw);
        })
        .catch((error: unknown) => {
          catalogFailedAt = Date.now();
          logCatalogFailure(error);
          throw error;
        })
        .finally(() => catalogFetches.delete(key));
      catalogFetches.set(key, pending);
    }
    return pending;
  }

  function catalogCoolingDown(): boolean {
    return (
      catalogFailedAt > 0 && Date.now() - catalogFailedAt < CATALOG_RETRY_MS
    );
  }

  /** Log the real reason once per distinct failure (a bad key looks like a one-model catalog). */
  function logCatalogFailure(error: unknown): void {
    const message = toProviderError(error).message;
    if (message === lastCatalogError) return;
    lastCatalogError = message;
    console.error(
      `cursor-sdk provider: model catalog unavailable (${message}); serving the fallback catalog. Check the API key or sign in from the Cursor settings screen.`,
    );
  }

  /**
   * Catalog for a session open. Never fails the open: without a catalog the
   * session starts on the fallback list and adopts the real one on its next
   * prompt (adoptCatalog).
   */
  async function ensureCatalog(
    config: ProviderSessionConfig,
  ): Promise<{ models: ProviderModel[]; raw: CursorModelListItem[] }> {
    const cached = readCache();
    if (cached) return { models: cached.models, raw: cached.raw };
    if (!catalogCoolingDown()) {
      // No explicit key required: the SDK falls back to CURSOR_API_KEY and
      // then the stored Cursor.auth.login() key by itself. Pass it through
      // only when the user configured one explicitly (env override, plugin
      // settings); otherwise omit it so the SDK's own fallback chain runs.
      try {
        return await fetchCatalog(await readKey(config));
      } catch {
        // Logged in fetchCatalog; fall through to the fallback list.
      }
    }
    return { models: [...fallbackCatalog().models], raw: [] };
  }

  /** A session opened on the fallback list picks up the real catalog once it exists. */
  function adoptCatalog(state: SessionState): void {
    if (state.rawModels.length > 0) return;
    const cached = readCache();
    if (!cached) return;
    state.models = cached.models;
    state.rawModels = cached.raw;
  }

  async function dispatch(input: ProviderInput, saved?: RecoverySession): Promise<void> {
    if (!saved && "sessionId" in input && dormant.has(input.sessionId)) {
      const id = input.sessionId;
      const snapshot = dormant.get(id)!;
      if (input.type === "session.open") throw new Error(`Session already exists: ${id}`);
      if (input.type === "session.close") {
        const opening = restoring.get(id);
        if (opening) {
          opening.interrupted = true;
          await opening.ready.catch(() => undefined);
        }
        forget(id);
      } else if (input.type === "session.can_stop_runtime") {
        emit({ type: "session.can_stop_runtime", sessionId: id, requestId: input.requestId, canStop: !restoring.has(id) });
        return;
      } else if (input.type === "session.interrupt") {
        const opening = restoring.get(id);
        if (opening) opening.interrupted = true;
        emit({ type: "request.completed", requestId: input.requestId });
        return;
      } else {
        let opening = restoring.get(id);
        if (!opening) {
          const ready = dispatch({ ...snapshot.open, history: "skip" }, snapshot)
            .then(() => forget(id))
            .finally(() => restoring.delete(id));
          opening = { ready, interrupted: false };
          restoring.set(id, opening);
        }
        await opening.ready;
        if (closed) throw new Error("Cursor connection is closed");
        if (opening.interrupted && input.type === "session.prompt") {
          throw new Error("Prompt canceled while restoring the Cursor session");
        }
      }
    }
    if (isRevertInput(input)) {
      const state = session(input.sessionId);
      await withSessionOpening(stateRootFor(state.config), () => revertSession(state, input));
      emit({ type: "request.completed", requestId: input.requestId });
      return;
    }
    switch (input.type) {
      case "catalog": {
        // Same fallback as ensureCatalog: explicit key when configured,
        // otherwise let the SDK use CURSOR_API_KEY / stored login itself.
        // No key anywhere just fails the list call, which falls back below.
        const apiKey =
          (await readStoredApiKey(settings)) ?? readProcessApiKey();
        const cached = readCache();
        if (catalogCoolingDown()) {
          emit({
            type: "catalog",
            requestId: input.requestId,
            catalog: cached ? toCatalog(cached.models) : fallbackCatalog(),
          });
          return;
        }
        try {
          const fresh = await fetchCatalog(apiKey);
          emit({
            type: "catalog",
            requestId: input.requestId,
            catalog: toCatalog(fresh.models),
          });
        } catch {
          emit({
            type: "catalog",
            requestId: input.requestId,
            catalog: cached ? toCatalog(cached.models) : fallbackCatalog(),
          });
        }
        return;
      }
      case "sessions": {
        emit({
          type: "sessions",
          requestId: input.requestId,
          sessions: await listSessions(input),
        });
        return;
      }
      case "session.open": {
        if (sessions.has(input.sessionId)) {
          throw new Error(`Session already exists: ${input.sessionId}`);
        }
        const { models, raw } = await ensureCatalog(input.config);
        const settings = { ...(input.config.settings ?? {}) };
        const state: SessionState = {
          id: input.sessionId,
          config: {
            ...input.config,
            mode: resolveCursorMode(input.config.mode, settings),
          },
          model: input.config.model,
          settings,
          models,
          rawModels: raw,
          // Seed from the daemon's launch config so a restored draft
          // (model + thinking + fast feature values) applies from the first
          // turn, not only after a configure round-trip.
          thinkingSelections:
            input.config.thinkingOption !== undefined
              ? {
                  [canonicalKey(raw, input.config.model)]:
                    input.config.thinkingOption,
                }
              : {},
          agent: null,
          runtimeAutoReview: false,
          activeTurnId: null,
          activeRun: null,
          closed: false,
          turnAbort: null,
          cancelPending: null,
          sendPending: null,
          turnSeq: saved?.turnSeq ?? 0,
          userMessageIds: saved?.userMessageIds.slice() ?? [],
          taskChildren: new Map(),
          pendingTaskUpdates: new Map(),
          slashCatalog: new Map(),
          turnDiag: null,
          compaction: null,
          autoCompaction: null,
          reconnect: null,
          contextMaxTokens: null,
          pendingSystemPrompt: null,
          protectedAgentId: null,
        };
        sessions.set(input.sessionId, state);
        try {
          await withSessionOpening(stateRootFor(state.config), () =>
            openSession(state, state.config, input.persistence, input.requestId, input.history),
          );
        } catch (error) {
          sessions.delete(input.sessionId);
          await closeAgent(state).catch(() => undefined);
          throw error;
        }
        return;
      }
      case "session.prompt": {
        const state = session(input.sessionId);
        // Accept the turn and return. Awaiting the whole run here serialized
        // every later message on the connection behind it: interrupts could
        // never be acknowledged, prompts for other sessions never emitted
        // `session.prompt_result`, and the daemon timed out with "run did not
        // start within 60 seconds". `runPrompt` emits the start result
        // synchronously; its failures are reported through turn/prompt events.
        void runPrompt(state, input.prompt).catch((error) =>
          failed(input, error),
        );
        return;
      }
      case "session.configure": {
        const state = session(input.sessionId);
        applyConfigure(state, input.changes);
        emit({ type: "request.completed", requestId: input.requestId });
        return;
      }
      case "session.interrupt": {
        cancelActiveTurn(session(input.sessionId), true, "interrupt");
        emit({ type: "request.completed", requestId: input.requestId });
        return;
      }
      case "session.can_stop_runtime": {
        const state = session(input.sessionId);
        emit({
          type: "session.can_stop_runtime",
          requestId: input.requestId,
          sessionId: state.id,
          canStop: !state.backgroundWork?.active,
        });
        return;
      }
      case "session.permission":
        // Local runs never ask: tool calls run headless, and the stream's
        // `request` event only announces the run's request id.
        throw new Error(`Unknown Cursor permission: ${input.permissionId}`);
      case "session.archive":
        await archiveSession(input.persistence);
        emit({ type: "request.completed", requestId: input.requestId });
        return;
      case "session.unarchive":
        await unarchiveSession(input.persistence);
        emit({ type: "request.completed", requestId: input.requestId });
        return;
      case "session.close": {
        const state = sessions.get(input.sessionId);
        if (state) {
          state.closed = true;
          sessions.delete(input.sessionId);
          cancelActiveTurn(state, false, "session_close");
          // Closing the SDK agent can wait on the runtime; the daemon only
          // needs the session gone, so finish teardown in the background.
          void closeAgent(state).catch(() => undefined);
        }
        emit({ type: "session.closed", sessionId: input.sessionId });
        return;
      }
      default: {
        const kind: string = (input as { type: string }).type;
        throw new Error(`Unsupported Cursor operation: ${kind}`);
      }
    }
  }

  function isRevertInput(
    value: ProviderInput,
  ): value is Extract<ProviderInput, { type: "session.revert" }> {
    return (value as { type: string }).type === "session.revert";
  }

  function failed(input: ProviderInput, error: unknown): void {
    const providerError = toProviderError(error);
    if (input.type === "session.prompt") {
      emit({
        type: "session.prompt_result",
        sessionId: input.sessionId,
        clientMessageId: input.prompt.clientMessageId,
        result: { type: "failed", error: providerError },
      });
    } else if ("requestId" in input) {
      emit({
        type: "request.failed",
        requestId: input.requestId,
        error: providerError,
      });
    }
  }

  function resolveModelSelection(
    state: SessionState,
  ):
    | { id: string }
    | { id: string; params: Array<{ id: string; value: string }> } {
    const modelId = state.model ?? DEFAULT_CURSOR_MODEL;
    const resolved = resolveCursorModelParams({
      modelId: state.model,
      rawModels: state.rawModels,
      thinkingSelections: state.thinkingSelections,
      fast: state.settings["fast"],
    });
    if (resolved) return resolved;
    return { id: modelId };
  }

  /**
   * Tool allowlist for this session. The daemon only sends exact MCP
   * preapprovals, so a non-empty toolPolicy means MCP-only (`["mcp"]`); an
   * ask-like mode means read-only. Never persisted by the SDK — re-passed on
   * every create/resume. Returns undefined for the SDK default toolset.
   * Documented in mapping.resolveCursorTools.
   */
  function sessionTools(
    state: SessionState,
  ): ["mcp"] | ["read", "grep", "glob", "ls"] | undefined {
    return resolveCursorTools({
      toolPolicy: state.config.toolPolicy,
      mode: state.config.mode,
    }) as ["mcp"] | ["read", "grep", "glob", "ls"] | undefined;
  }

  /**
   * Code mode's custom tools for the next run (`{}` clears them) and the
   * servers it takes over. Per send because a mode switch does not reopen the
   * runtime.
   */
  async function codeModeTurn(state: SessionState): Promise<CodeModeTurn> {
    const servers = scriptableServers(state.config.mcpServers);
    const allowed =
      Object.keys(servers).length > 0 &&
      codeModeAllowed({
        mode: state.config.mode,
        toolPolicy: state.config.toolPolicy,
        enabled: await readCodeModeSetting(),
        env: process.env,
      });
    if (!allowed) {
      closeCodeMode(state);
      return { tools: {}, covered: [] };
    }
    const key = codeModeKey(servers, state.config.cwd);
    if (state.codeMode?.key !== key) {
      closeCodeMode(state);
      state.codeMode = createCodeMode(servers, state.config.cwd);
    }
    return state.codeMode.turn();
  }

  /** Closes in the background: a stalled MCP server must not hold up teardown. */
  function closeCodeMode(state: SessionState): void {
    const codeMode = state.codeMode;
    state.codeMode = undefined;
    void codeMode?.close().catch(() => undefined);
  }

  async function resumeAgent(
    state: SessionState,
    agentId: string,
    apiKey: string | undefined,
    store: CursorLocalAgentStore,
  ): Promise<CursorAgent> {
    const { Agent } = loadCursorSdk();
    const tools = sessionTools(state);
    return (await Agent.resume(agentId, {
      ...(apiKey ? { apiKey } : {}),
      model: resolveModelSelection(state),
      ...(tools ? { tools } : {}),
      ...(usesPaseoDelegation(state.config)
        ? { disallowedTools: ["task"] }
        : {}),
      local: localOptions(state, store),
    })) as CursorAgent;
  }

  /**
   * The SDK reads `autoReview` once per runtime, so a switch between
   * Auto-review and Bypass reopens the same agent with the new flag.
   */
  async function syncReviewRuntime(state: SessionState): Promise<void> {
    const autoReview = isAutoReviewMode(state.config.mode);
    if (!state.agent || state.runtimeAutoReview === autoReview) return;
    await waitForPriorCancel(state);
    const agentId = state.agent.agentId;
    const apiKey = await readKey(state.config);
    const store = await openStore(state.config);
    await closeAgent(state, { keepProtection: true });
    state.agent = await resumeAgent(state, agentId, apiKey, store);
    protectSessionAgent(state);
    state.runtimeAutoReview = autoReview;
  }

  async function hasSavedTurns(
    store: CursorLocalAgentStore,
    agentId: string,
  ): Promise<boolean> {
    try {
      const agent = await store.agents.get({ agentId });
      return Boolean(
        agent?.latestCheckpoint?.rootBlobId ?? agent?.latestCheckpoint?.blobId,
      );
    } catch {
      return false;
    }
  }

  async function openSession(
    state: SessionState,
    config: ProviderSessionConfig,
    persistence: ProviderPersistence | undefined,
    requestId: string,
    history: "replay" | "skip",
  ): Promise<void> {
    const { Agent } = loadCursorSdk();
    const persistedAgentId = persistence
      ? persistenceSchema.parse(persistence).data.agentId
      : undefined;
    // Protect before the store opens (openStore schedules a retention prune
    // that could otherwise plan this agent before its runtime exists).
    if (persistedAgentId) {
      protectAgent(stateRootFor(config), persistedAgentId);
      state.protectedAgentId = persistedAgentId;
    }
    // Explicit key when configured; otherwise omit so the SDK falls back to
    // CURSOR_API_KEY / stored login itself.
    const apiKey = await readKey(config);
    const store = await openStore(config);
    if (persistedAgentId) await settleOrphan(store, persistedAgentId);
    const hasExistingTurns = persistedAgentId
      ? await hasSavedTurns(store, persistedAgentId)
      : false;
    const tools = sessionTools(state);
    const autoReview = isAutoReviewMode(config.mode);
    const agent = (
      persistedAgentId
        ? await resumeAgent(state, persistedAgentId, apiKey, store)
        : await Agent.create({
            ...(apiKey ? { apiKey } : {}),
            model: resolveModelSelection(state),
            ...(tools ? { tools } : {}),
            ...(usesPaseoDelegation(config)
              ? { disallowedTools: ["task"] }
              : {}),
            local: localOptions(state, store),
            mcpServers: toMcpServers(config.mcpServers),
          })
    ) as CursorAgent;
    state.agent = agent;
    protectSessionAgent(state);
    state.runtimeAutoReview = autoReview;
    state.pendingSystemPrompt = hasExistingTurns
      ? null
      : normalizeSystemPrompt(config.systemPrompt);
    if (config.persist) {
      const value = {
        version: 1,
        data: { agentId: agent.agentId },
      } as ProviderPersistence;
      emit({
        type: "session.persistence",
        sessionId: state.id,
        persistence: value,
      });
    }
    emit({
      type: "session.opened",
      requestId,
      sessionId: state.id,
      capabilities,
      restoration: "core",
      ...(config.persist
        ? {
            persistence: {
              version: 1,
              data: { agentId: agent.agentId },
            } as ProviderPersistence,
          }
        : {}),
      cwd: config.cwd,
      ...(config.title ? { title: config.title } : {}),
    });
    emit({
      type: "session.config",
      sessionId: state.id,
      config: publishableConfig(currentConfig(state)),
    });
    let slashEntries: CursorSlashEntry[];
    try {
      slashEntries = await discoverCursorSlashCatalog(config.cwd);
    } catch (error) {
      console.error(
        `cursor-sdk provider: slash catalog scan failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      slashEntries = fallbackSlashCatalog();
    }
    // The SDK itself falls back to the daemon's CURSOR_API_KEY, then the
    // stored login; the dashboard calls use the same key it runs with.
    const remoteCredentials = await resolveRemoteCredentials(
      apiKey ?? readProcessApiKey(),
    );
    const gitRepo = remoteCredentials ? await insideGitRepo(config.cwd) : false;
    const cachedRemote = remoteCredentials
      ? remoteCommands.peek(remoteCredentials)
      : null;
    publishSlashCatalog(
      state,
      cachedRemote
        ? mergeRemoteSlashEntries(
            slashEntries,
            toRemoteSlashEntries(cachedRemote, { insideGitRepo: gitRepo }),
          )
        : slashEntries,
    );
    if (remoteCredentials && !cachedRemote) {
      void addRemoteCommands(state, slashEntries, remoteCredentials, gitRepo);
    }
    if (persistedAgentId && history === "replay") {
      await replayHistory(state, store, persistedAgentId);
    }
    await emitContextWindow(state);
    emit({ type: "session.ready", requestId, sessionId: state.id });
  }

  function publishSlashCatalog(
    state: SessionState,
    entries: CursorSlashEntry[],
  ): void {
    state.slashCatalog = new Map(entries.map((entry) => [entry.name, entry]));
    emit({
      type: "session.commands",
      sessionId: state.id,
      commands: toProviderCommands(entries),
    });
  }

  /** Republishes the menu once team/Cursor commands arrive; never fails the session. */
  async function addRemoteCommands(
    state: SessionState,
    local: CursorSlashEntry[],
    credentials: RemoteCommandCredentials,
    gitRepo: boolean,
  ): Promise<void> {
    try {
      const remote = toRemoteSlashEntries(
        await remoteCommands.get(credentials),
        { insideGitRepo: gitRepo },
      );
      lastRemoteCommandError = null;
      if (state.closed || remote.length === 0) return;
      publishSlashCatalog(state, mergeRemoteSlashEntries(local, remote));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message === lastRemoteCommandError) return;
      lastRemoteCommandError = message;
      console.error(
        `cursor-sdk provider: team and Cursor commands unavailable (${message}); the slash menu shows local skills and commands only.`,
      );
    }
  }

  /**
   * Before `Agent.resume`: settle a run the store still marks active although
   * no run for the agent is live here. That run belonged to a plugin process
   * that crashed or reloaded; left alone, every send fails with
   * "Agent … already has active run".
   */
  async function settleOrphan(
    store: CursorLocalAgentStore,
    agentId: string,
  ): Promise<void> {
    if (hasLiveRun(agentId)) return;
    const settled = await settleOrphanedRun(store, agentId);
    if (settled) {
      console.error(
        `cursor-sdk provider: cancelled orphaned run ${settled} of ${agentId}`,
      );
    }
  }

  function hasLiveRun(agentId: string): boolean {
    for (const other of sessions.values()) {
      if (other.agent?.agentId !== agentId) continue;
      if (other.activeRun || other.sendPending || other.cancelPending)
        return true;
    }
    return false;
  }

  function applyConfigure(
    state: SessionState,
    changes: ProviderConfigChanges,
  ): void {
    if (changes.model !== undefined) {
      // Model switches apply on the next prompt; the SDK resolves per-send.
      // Re-key the thinking dropdown to the new model (stored selection if
      // valid, else the new model's default) so a stale value from the old
      // model never leaks into params or selection.
      state.model = changes.model ?? undefined;
    }
    if (
      changes.thinkingOption !== undefined &&
      changes.thinkingOption !== null
    ) {
      // Thinking ids are thinking-param *values* (low/medium/high/…) for the
      // current model; resolveThinkingParam throws for unknown ids. Stored
      // per raw model id so switching models keeps each model's own value.
      const { value } = resolveThinkingParam({
        thinkingOption: changes.thinkingOption,
        modelId: state.model,
        rawModels: state.rawModels,
      });
      const key =
        findRawModel(state.rawModels, state.model)?.id ??
        state.model ??
        "default";
      state.thinkingSelections[key] = value;
    }
    if (changes.thinkingOption === null) {
      const key =
        findRawModel(state.rawModels, state.model)?.id ??
        state.model ??
        "default";
      delete state.thinkingSelections[key];
    }
    applySettings(
      state.settings,
      changes.settings as Record<string, unknown> | undefined,
    );
    if (changes.mode !== undefined) {
      // An Auto-review/Bypass switch takes effect on the next prompt, which
      // reopens the runtime (see syncReviewRuntime).
      state.config = {
        ...state.config,
        mode: resolveCursorMode(changes.mode ?? undefined, state.settings),
      };
    }
    emit({
      type: "session.config",
      sessionId: state.id,
      config: publishableConfig(currentConfig(state)),
    });
  }

  /** Emit the current session config: selected model, its thinking value, per-model dropdown, settings. */
  function currentConfig(
    state: SessionState,
  ): Parameters<typeof publishableConfig>[0] {
    return {
      model: state.model,
      mode: state.config.mode,
      thinkingOption: selectedThinkingOption({
        rawModels: state.rawModels,
        modelId: state.model,
        thinkingSelections: state.thinkingSelections,
      }),
      settings: state.settings,
      models: state.models,
      rawModels: state.rawModels,
      thinkingSelections: state.thinkingSelections,
    };
  }

  async function runPrompt(
    state: SessionState,
    prompt: ProviderPrompt,
  ): Promise<void> {
    if (!state.agent) throw new Error("Cursor session is not open");
    adoptCatalog(state);
    if (
      prompt.input.type === "command" &&
      !state.slashCatalog.has(prompt.input.name)
    ) {
      emit({
        type: "session.prompt_result",
        sessionId: state.id,
        clientMessageId: prompt.clientMessageId,
        result: {
          type: "failed",
          error: { message: `Unknown Cursor command: ${prompt.input.name}` },
        },
      });
      return;
    }
    const compact = isCompactPrompt(prompt, state.slashCatalog);
    if (state.activeTurnId) {
      if (prompt.delivery === "steer" && !compact) {
        const outcome = await state.activeRun
          ?.steer?.(promptText(prompt, state.slashCatalog).text)
          .catch(() => undefined);
        const delivered =
          outcome === "complete_delivered" ||
          (typeof outcome === "object" && outcome.outcome === "queued");
        if (delivered && state.activeTurnId) {
          emit({
            type: "session.prompt_result",
            sessionId: state.id,
            clientMessageId: prompt.clientMessageId,
            result: { type: "steer", turnId: state.activeTurnId },
          });
          return;
        }
      }
      throw new Error(
        "Cursor already has an active turn; wait for it to finish",
      );
    }
    if (prompt.delivery === "steer") {
      emit({
        type: "session.prompt_result",
        sessionId: state.id,
        clientMessageId: prompt.clientMessageId,
        result: {
          type: "failed",
          error: { message: "There is no active turn to steer" },
        },
      });
      return;
    }
    const { text, images } = compact
      ? { text: "", images: [] }
      : promptText(prompt, state.slashCatalog);
    const turnId = newId("turn");
    const turnAbort = new AbortController();
    state.activeTurnId = turnId;
    state.turnAbort = turnAbort;
    state.compaction = compact
      ? { turnId, itemId: null, completed: false }
      : null;
    state.autoCompaction = null;
    clearReconnect(state);
    state.turnSeq += 1;
    const messageId = `user:${state.turnSeq}`;
    emit({
      type: "session.prompt_result",
      sessionId: state.id,
      clientMessageId: prompt.clientMessageId,
      result: { type: "turn", turnId },
    });
    emit({
      type: "session.turn",
      sessionId: state.id,
      turnId,
      state: "started",
    });
    emit({
      type: "timeline.item",
      sessionId: state.id,
      item: {
        type: "user_message",
        id: messageId,
        text: compact
          ? "/compact"
          : prompt.input.type === "command"
            ? promptLabel(prompt)
            : text,
        clientMessageId: prompt.clientMessageId,
        revertToken: { messageId },
      },
    });
    state.userMessageIds.push(messageId);
    const turnDiag = beginTurnDiagnostics({
      sessionId: state.id,
      turnId,
      agentId: state.agent?.agentId,
      model: state.model,
      storeFiles: diagnosticStoreFiles(state),
    });
    state.turnDiag = turnDiag;
    let outcome: TurnOutcome = { status: "canceled" };
    const carriedSystemPrompt = compact ? null : state.pendingSystemPrompt;
    const wireText = carriedSystemPrompt
      ? prependSystemPrompt(text, carriedSystemPrompt)
      : text;
    try {
      await syncReviewRuntime(state);
      const result = await sendWithRetry(
        state,
        compact ? null : { text: wireText, images },
        turnId,
        turnAbort.signal,
        turnDiag,
        carriedSystemPrompt
          ? () => {
              if (state.pendingSystemPrompt === carriedSystemPrompt) {
                state.pendingSystemPrompt = null;
              }
            }
          : undefined,
      );
      if (result.status === "error")
        outcome = { status: "failed", error: result.error };
      // An interrupt already settled this turn (cleared activeTurnId and
      // emitted `canceled`); never overwrite a newer turn's state.
      if (state.activeTurnId !== turnId) {
        outcome = { ...outcome, status: "canceled" };
        return;
      }
      clearReconnect(state);
      finishTasks(state, result.status === "finished" ? "completed" : "failed");
      state.activeTurnId = null;
      state.activeRun = null;
      state.turnAbort = null;
      if (result.status === "cancelled") {
        emit({
          type: "session.turn",
          sessionId: state.id,
          turnId,
          state: "canceled",
        });
        return;
      }
      if (result.status === "error") {
        emit({
          type: "session.turn",
          sessionId: state.id,
          turnId,
          state: "failed",
          error: result.error ?? { message: "Cursor run failed" },
        });
        return;
      }
      outcome = { status: "completed" };
      if (state.compaction?.turnId === turnId && !state.compaction.completed) {
        emit({
          type: "timeline.item",
          sessionId: state.id,
          item: {
            type: "notification",
            id: newId("compaction-missing"),
            level: "warning",
            message:
              "Cursor finished the compaction run without reporting a summary.",
          },
        });
      }
      emit({
        type: "session.turn",
        sessionId: state.id,
        turnId,
        state: "completed",
      });
    } catch (error) {
      const failure = toProviderError(error);
      outcome = {
        status: state.activeTurnId === turnId ? "failed" : "canceled",
        error: failure,
      };
      if (state.activeTurnId !== turnId) return;
      clearReconnect(state);
      finishTasks(state, "failed");
      state.activeTurnId = null;
      state.activeRun = null;
      state.turnAbort = null;
      emit({
        type: "session.turn",
        sessionId: state.id,
        turnId,
        state: "failed",
        error: failure,
      });
    } finally {
      if (state.turnDiag === turnDiag) state.turnDiag = null;
      turnDiag.end(outcome);
    }
  }

  /**
   * A replacement turn must not race the SDK cancel of the turn it replaces.
   * Wait for it, but never longer than the daemon's interrupt budget: a hung
   * cancel should cost the new turn a short delay, not a dead agent.
   */
  async function waitForPriorCancel(state: SessionState): Promise<void> {
    const cancel = state.cancelPending;
    if (!cancel) return;
    // A live `send` can take a few seconds; waiting for it is better than
    // racing the SDK's "agent already has active run" rejection. A hung send
    // still gets a hard cap so a new turn is not blocked forever.
    await Promise.race([cancel, sleep(30_000)]);
    if (state.cancelPending === cancel) state.cancelPending = null;
  }

  async function sendWithRetry(
    state: SessionState,
    /** `null` summarizes the conversation (`/compact`) instead of sending. */
    message: {
      text: string;
      images: Array<{ data: string; mimeType: string }>;
    } | null,
    turnId: string,
    signal: AbortSignal,
    turnDiag: TurnDiagnostics,
    onAccepted?: () => void,
  ): Promise<
    | { status: "finished" | "cancelled" }
    | { status: "error"; error: { message: string; code?: string } }
  > {
    const agent = state.agent!;
    const active = () => !signal.aborted && !state.closed && state.activeTurnId === turnId && state.agent === agent;
    const delivery = new TurnDelivery(newId, ({ id, text }) => {
      if (active()) emit({
        type: "timeline.item",
        sessionId: state.id,
        item: { type: "assistant_message", id, messageId: id, text },
      });
    });
    let accepted = false;
    const markAccepted = () => {
      if (accepted || !active()) return;
      accepted = true;
      onAccepted?.();
    };
    // Snapshot the selection and tools once. No prompt, mode override, new agent
    // or additional system instructions on a checkpoint continuation.
    const model = resolveModelSelection(state);
    const codeMode = await codeModeTurn(state);
    const local = { customTools: codeMode.tools };
    // `{}`, not undefined, when code mode covers every server: the SDK falls
    // back to the agent's own servers when a send passes none.
    const mcpServers =
      toMcpServers(omitServers(state.config.mcpServers, codeMode.covered)) ?? (codeMode.covered.length > 0 ? {} : undefined);
    const mode = toAgentMode(state.config.mode);
    let total: CursorTokenUsage | undefined;
    let recovery: string | undefined;
    let repeatedReset = false;
    const interruptedReply = (reason: string, code?: string) => {
      if (delivery.hasDraft) {
        recoveryNotice(state, "warning", "Connection lost. The last streamed reply above is preserved but may be incomplete. Check tool results before retrying.");
      }
      return { status: "error" as const, error: { message: reason, code } };
    };
    await waitForPriorCancel(state);
    for (let attempt = 1; active(); attempt++) {
      const started = Date.now();
      turnDiag.attempt(attempt);
      let run: CursorRun | undefined;
      let failure: unknown;
      let settled = false;
      let failedRun = false;
      let streamed: CursorTokenUsage | undefined;
      const options = {
        model, mcpServers, local,
        onDelta: ({ update }: { update: CursorInteractionUpdate }) => {
          if (settled || !active()) return;
          turnDiag.delta(update.type);
          if (update.type === "model-call-completed" || update.type === "tool-call-delta") markAccepted();
          acceptDelta(state, turnId, update);
        },
      };
      try {
        const sending = recovery
          ? agent.resumeTurn!(options)
          : message === null
            ? agent.summarize()
            : agent.send(message.images.length ? message : message.text, { ...options, mode });
        state.sendPending = sending;
        try {
          run = await sending;
        } finally {
          if (state.sendPending === sending) state.sendPending = null;
        }
        turnDiag.run(run);
        // cancelActiveTurn owns cancellation of an in-flight send or resume.
        if (!active()) return { status: "cancelled" };
        state.activeRun = run;
        state.onTransportRetry = () => {
          if (!active() || settled || repeatedReset || !run || state.activeRun !== run || !message) return;
          if (!delivery.interrupted()) return;
          repeatedReset = true;
          turnDiag.note("repeated_reset_draft", { attempt });
          state.cancelPending = cancelRun(run);
        };
        const repeatCancel = await drainRun(state, run, turnId, delivery, turnDiag, markAccepted, (usage) => {
          streamed = addUsage(streamed, usage);
          emitTurnUsage(state, turnId, toUsage(addUsage(total, streamed)));
        });
        if (!active()) return { status: "cancelled" };
        if (repeatedReset) break;
        if (repeatCancel) {
          // The answer was delivered. Keep cancellation registered for the
          // next send without blocking this turn on a stalled SDK wait().
          state.activeRun = null;
          clearReconnect(state);
          return { status: "finished" };
        }
        const result = await run.wait();
        if (repeatedReset) break;
        settled = true;
        if (!active()) return { status: "cancelled" };
        state.activeRun = null;
        clearReconnect(state);
        if (result.status !== "finished") {
          turnDiag.note("run_result", {
            attempt, runId: run.id, status: result.status,
            error: result.error?.message, code: result.error?.code,
          });
        }
        if (result.usage?.inputTokens || result.usage?.outputTokens) markAccepted();
        total = addUsage(total, result.usage ?? streamed);
        const usage = {
          ...toUsageWithCost(total, await readTurnCostUsd(state)),
          ...(await contextUsage(state, run.id)),
        };
        if (!active()) return { status: "cancelled" };
        emitTurnUsage(state, turnId, usage);
        if (result.status === "finished") {
          markAccepted();
          delivery.finish(message ? result.result : undefined);
          if (recovery) recoveryNotice(state, "info", "Cursor finished after resuming from the saved step.");
          return { status: "finished" };
        }
        if (result.status === "cancelled") return { status: "cancelled" };
        failedRun = result.status === "error" && result.id === run.id;
        failure = result.error ?? new Error("Cursor run failed");
        // The final reset has no reconnect callback. Count its draft before
        // deciding whether a checkpoint would just generate a fourth copy.
        if (message && failedRun && isInterruptedTurn(classifyCursorError(failure)) && delivery.interrupted()) {
          repeatedReset = true;
          turnDiag.note("repeated_reset_draft", { attempt, terminal: true });
        }
      } catch (error) {
        if (!active()) return { status: "cancelled" };
        turnDiag.note("send_threw", { attempt, error: describeError(error) });
        // A thrown stream/wait is ambiguous, never a rejection of the prompt.
        if (run && !settled && run.status === "running") state.cancelPending = cancelRun(run);
        failure = error;
      } finally {
        settled = true;
        if (state.turnDiag === turnDiag) state.onTransportRetry = undefined;
        delivery.boundary();
        if (delivery.replays) turnDiag.note("assistant_replay", { count: delivery.replays });
      }
      if (!active()) return { status: "cancelled" };
      if (repeatedReset) break;
      state.activeRun = null;
      clearReconnect(state);
      const classified = classifyCursorError(failure);
      const elapsed = Date.now() - started;
      let reason = failureMessage(classified, elapsed);
      if (recovery) {
        reason = `${recovery}. Checkpoint recovery failed: ${reason}. Prompt not resent.`;
        turnDiag.note("checkpoint_exhausted", { attempt, code: classified.code });
        recoveryNotice(state, "error", reason);
      } else if (isInterruptedTurn(classified)) {
        // SDK retries have already run. Its resumeTurn also rejects completed
        // answers, missing saves and busy agents. Never fall back to send().
        if (failedRun && message && run && agent.resumeTurn && !delivery.pendingTool) {
          await sleep(retry.baseDelayMs, signal);
          if (!active()) return { status: "cancelled" };
          if (await canResume(state, run)) {
            if (!active()) return { status: "cancelled" };
            markAccepted();
            recovery = reason;
            const transport = turnDiag.rotateTransport();
            turnDiag.note("checkpoint_resume", { runId: run.id, attempt, transport });
            recoveryNotice(state, "warning", `${reason}. Resuming once from the saved step without resending the prompt…`);
            continue;
          }
        }
        if (!active()) return { status: "cancelled" };
        reason += ". No safe checkpoint recovery available. Prompt not resent.";
        turnDiag.note("checkpoint_unavailable", { attempt });
        recoveryNotice(state, "error", reason);
      } else if (!accepted && !run) {
        // Once the SDK handed us a Run, even an empty stream is not proof
        // that no work occurred. Retry only a rejected send, never that run.
        const delay = retryDelayFor(classified, attempt, elapsed, retry);
        if (delay !== undefined) {
          turnDiag.note("plugin_retry", { attempt, error: reason, code: classified.code, delayMs: delay });
          emitRetryNotice(state, turnId, attempt, classified.message);
          await sleep(delay, signal);
          continue;
        }
      }
      if (recovery || isInterruptedTurn(classified)) return interruptedReply(reason, classified.code);
      return { status: "error", error: { message: reason, code: classified.code } };
    }
    if (repeatedReset && active()) {
      turnDiag.note("repeat_transport_retired", { transport: turnDiag.rotateTransport() });
      return interruptedReply("Stopped repeated replies after connection resets. Prompt not resent.", "internal");
    }
    return { status: "cancelled" };
  }

  async function canResume(state: SessionState, run: CursorRun): Promise<boolean> {
    const agentId = run.agentId;
    if (state.agent?.agentId !== agentId) return false;
    try {
      const store = await openStore(state.config);
      const saved = await store.runs.get({ agentId, runId: run.id });
      if (saved?.status !== "error" || saved.runId !== run.id || saved.agentId !== agentId) return false;
      const blob = checkpointBlobId(saved.latestCheckpointRef);
      if (!blob || blob === checkpointBlobId(saved.startCheckpointRef)) return false;
      const owner = await store.agents.get({ agentId });
      return !!owner && (owner.status === "idle" || owner.status === "error") &&
        !owner.activeRunId && checkpointBlobId(owner.latestCheckpoint) === blob;
    } catch {
      return false;
    }
  }

  function recoveryNotice(state: SessionState, level: "warning" | "info" | "error", message: string): void {
    emit({
      type: "timeline.item", sessionId: state.id,
      item: { type: "notification", id: newId("recovery"), level, message },
    });
  }

  function emitRetryNotice(
    state: SessionState,
    turnId: string,
    attempt: number,
    message: string,
  ): void {
    emit({
      type: "session.notice",
      sessionId: state.id,
      notice: {
        id: `${turnId}:retry-${attempt}`,
        severity: "warning",
        title: `Cursor retry ${attempt}/${retry.maxAttempts - 1}`,
        description: message,
      },
    });
  }

  /**
   * Best-effort billed cost for the just-finished turn. agent.getUsage() is
   * a key-only API read (no inference); totalCostUsd is eventually
   * consistent and may lag right after a run, so absence is normal and never
   * fails the turn. Emits nothing when there is neither usage nor cost.
   */
  async function readTurnCostUsd(
    state: SessionState,
  ): Promise<number | undefined> {
    try {
      const agent = state.agent;
      if (!agent) return undefined;
      const billed = (await agent.getUsage()) as
        CursorAgentUsage | null | undefined;
      const cost = billed?.cost;
      const cents =
        cost && typeof cost.chargedCents === "number"
          ? cost.chargedCents
          : cost && typeof cost.rawCostCents === "number"
            ? cost.rawCostCents
            : undefined;
      return typeof cents === "number" && Number.isFinite(cents)
        ? cents / 100
        : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Context fill from the conversation checkpoint (`used_tokens` / `max_tokens`).
   * Empty when the agent has no checkpoint yet. Never falls back to billed
   * usage: that sum counts every model call and jumps the wrong way on compaction.
   */
  async function contextUsage(
    state: SessionState,
    runId?: string,
  ): Promise<
    Pick<ProviderUsage, "contextWindowMaxTokens" | "contextWindowUsedTokens">
  > {
    const window = await loadContextWindow(state, runId);
    if (!window) return {};
    state.contextMaxTokens = window.maxTokens;
    return {
      contextWindowMaxTokens: window.maxTokens,
      contextWindowUsedTokens: window.usedTokens,
    };
  }

  /**
   * Mid-turn fill from a finished model call: its prompt plus its reply, which
   * is what the checkpoint's `used_tokens` records (Cursor's `inputTokens`
   * already includes cache reads and writes). Needs the window size from an
   * earlier checkpoint read; the turn's end re-reads the checkpoint.
   */
  function emitLiveContext(state: SessionState, usedTokens: number): void {
    const max = state.contextMaxTokens;
    if (!max || !Number.isFinite(usedTokens) || usedTokens <= 0) return;
    emit({
      type: "session.usage",
      sessionId: state.id,
      usage: {
        contextWindowMaxTokens: max,
        contextWindowUsedTokens: Math.min(usedTokens, max),
      },
    });
  }

  async function emitContextWindow(state: SessionState): Promise<void> {
    const usage = await contextUsage(state);
    if (Object.keys(usage).length === 0) return;
    emit({ type: "session.usage", sessionId: state.id, usage });
  }

  async function loadContextWindow(state: SessionState, runId?: string) {
    const agentId = state.agent?.agentId;
    if (!agentId) return undefined;
    try {
      const store = await openStore(state.config);
      return await readAgentContextWindow(store, agentId, runId);
    } catch {
      return undefined;
    }
  }

  function emitTurnUsage(
    state: SessionState,
    turnId: string,
    usage: ProviderUsage,
  ): void {
    if (Object.keys(usage).length === 0) return;
    emit({ type: "session.usage", sessionId: state.id, turnId, usage });
  }

  async function drainRun(
    state: SessionState,
    run: CursorRun,
    turnId: string,
    delivery: TurnDelivery,
    turnDiag: TurnDiagnostics,
    markAccepted: () => void,
    onUsage: (usage: CursorTokenUsage) => void,
  ): Promise<boolean> {
    let consecutiveReplays = 0;
    for await (const event of run.stream()) {
      if (state.closed || state.activeTurnId !== turnId) break;
      turnDiag.event(event);
      switch (event.type) {
        case "user":
          markAccepted();
          delivery.boundary(true);
          continue;
        case "summary":
          markAccepted();
          delivery.boundary(true);
          acceptSummary(state, turnId, event);
          continue;
        case "usage": {
          markAccepted();
          const before = delivery.replays;
          delivery.boundary();
          // A single duplicate may precede a goal continuation. Only stop
          // a loop of repeated complete replies with no new progress.
          if (delivery.replays > before && !delivery.pendingTool) {
            if (++consecutiveReplays >= 2) {
              turnDiag.note("repeat_turn_ended_cancel", { consecutiveReplays });
              state.cancelPending = cancelRun(run);
              return true;
            }
            continue;
          }
          consecutiveReplays = 0;
          onUsage(event.usage);
          continue;
        }
        case "assistant":
          markAccepted();
          for (const block of event.message.content) {
            if (block.type === "text") delivery.append(block.text);
          }
          continue;
        case "status":
          // Defer terminal errors to wait(): recovery can still succeed.
          continue;
        case "tool_call":
        case "thinking":
        case "task":
          markAccepted();
      }
      const itemId = event.type === "tool_call" ? delivery.tool(event) : newId("item");
      if (!itemId) continue;
      const item = toTimelineItem(event, { itemId });
      if (event.type === "tool_call" && item) trackTaskToolCall(state, event, item);
      if (item) emit({ type: "timeline.item", sessionId: state.id, item });
    }
    return false;
  }

  function finishTasks(state: SessionState, status: "completed" | "failed"): void {
    for (const childId of state.taskChildren.values()) finishChild(childId, status);
    state.taskChildren.clear();
    state.pendingTaskUpdates.clear();
  }

  /**
   * `send` onDelta: the SDK streams a running subagent's text, reasoning and
   * tool calls only here (run.stream() carries just the parent's `task` card).
   * Runs inline on the SDK's delta path, so it must stay synchronous and cheap.
   */
  function acceptDelta(
    state: SessionState,
    turnId: string,
    update: CursorInteractionUpdate,
  ): void {
    if (state.closed || state.activeTurnId !== turnId) return;
    if (update.type === "model-call-completed") {
      const { usage } = update as Extract<
        CursorInteractionUpdate,
        { type: "model-call-completed" }
      >;
      emitLiveContext(state, usage.inputTokens + usage.outputTokens);
      return;
    }
    if (update.type !== "tool-call-delta") return;
    const { callId, taskUpdate } = update as Extract<
      CursorInteractionUpdate,
      { type: "tool-call-delta" }
    >;
    const childId = state.taskChildren.get(callId);
    if (childId) {
      applyTaskUpdate(childId, taskUpdate);
      return;
    }
    let pending = state.pendingTaskUpdates.get(callId);
    if (!pending) {
      if (state.pendingTaskUpdates.size >= MAX_PENDING_TASK_CALLS) return;
      pending = [];
      state.pendingTaskUpdates.set(callId, pending);
    }
    if (pending.length < MAX_PENDING_TASK_UPDATES) pending.push(taskUpdate);
  }

  /**
   * The SDK's transport retry is silent on the message stream. Paseo appends
   * every notification and cannot remove one, so a reconnect that succeeds
   * within RECONNECT_NOTICE_DELAY_MS posts nothing; only a stall that outlasts
   * it gets one warning. Every state still lands in the turn diagnostics.
   */
  function acceptConnectionState(
    state: SessionState,
    change: CursorConnectionState,
  ): void {
    const turnId = state.activeTurnId;
    state.turnDiag?.note("connection", {
      state: change.state,
      ...(change.state === "reconnecting"
        ? {
            attempt: change.attempt,
            ...(change.trigger?.errorClass
              ? { errorClass: change.trigger.errorClass }
              : {}),
            ...(change.trigger?.stallAborted ? { stallAborted: true } : {}),
          }
        : {}),
    });
    if (change.state === "connected" || state.closed || !turnId) {
      if (!state.closed && turnId && state.reconnect?.turnId === turnId && state.reconnect.warned) {
        recoveryNotice(state, "info", "Cursor connection restored.");
      }
      clearReconnect(state);
      return;
    }
    if (state.reconnect?.turnId === turnId) return;
    state.onTransportRetry?.();
    clearReconnect(state);
    const outage = {
      turnId,
      warned: false,
      timer: setTimeout(() => {
        if (state.reconnect !== outage || state.closed) return;
        outage.warned = true;
        if (state.activeTurnId !== turnId) return;
        emit({
          type: "timeline.item",
          sessionId: state.id,
          item: {
            type: "notification",
            id: newId("reconnect"),
            level: "warning",
            message: "Cursor connection dropped; still reconnecting…",
          },
        });
      }, RECONNECT_NOTICE_DELAY_MS),
    };
    outage.timer.unref?.();
    state.reconnect = outage;
  }

  function clearReconnect(state: SessionState): void {
    if (state.reconnect) clearTimeout(state.reconnect.timer);
    state.reconnect = null;
  }

  /**
   * `summary` stream messages: Cursor summarizes on `/compact` and on its own
   * when the context fills. `error` leaves the conversation unchanged.
   */
  function acceptSummary(
    state: SessionState,
    turnId: string,
    event: { status: "running" | "completed" | "error"; fallback?: boolean },
  ): void {
    const manual = state.compaction?.turnId === turnId;
    const compaction = manual
      ? state.compaction!
      : (state.autoCompaction ??= { turnId, itemId: null, completed: false });
    compaction.itemId ??= newId("compaction");
    if (event.status === "error") {
      compaction.completed = true;
      emit({
        type: "timeline.item",
        sessionId: state.id,
        item: {
          type: "notification",
          id: compaction.itemId,
          level: "error",
          message: "Cursor couldn't summarize; the conversation is unchanged.",
        },
      });
    } else {
      compaction.completed = event.status === "completed";
      emit({
        type: "timeline.item",
        sessionId: state.id,
        item: {
          type: "compaction",
          id: compaction.itemId,
          status: compaction.completed ? "completed" : "loading",
          trigger: manual ? "manual" : "auto",
        },
      });
      if (event.fallback === true) {
        emit({
          type: "timeline.item",
          sessionId: state.id,
          item: {
            type: "notification",
            id: newId("compaction-fallback"),
            level: "warning",
            message:
              "Summarized from a trimmed transcript: long messages may be cut short.",
          },
        });
      }
    }
    if (compaction.completed && !manual) state.autoCompaction = null;
  }

  function applyTaskUpdate(childId: string, update: CursorTaskUpdate): void {
    const child = children.get(childId);
    if (!child || child.status !== "running") return;
    if (update.type === "text-delta") {
      child.reasoning = null;
      child.text ??= { id: newId("child-text"), value: "" };
      child.text.value += update.text;
      emit({
        type: "timeline.item",
        sessionId: childId,
        item: {
          type: "assistant_message",
          id: child.text.id,
          messageId: child.text.id,
          text: child.text.value,
        },
      });
      return;
    }
    if (update.type === "thinking-delta") {
      child.reasoning ??= { id: newId("child-reasoning"), value: "" };
      child.reasoning.value += update.text;
      emit({
        type: "timeline.item",
        sessionId: childId,
        item: {
          type: "reasoning",
          id: child.reasoning.id,
          text: child.reasoning.value,
        },
      });
      return;
    }
    if (update.type === "thinking-completed") {
      child.reasoning = null;
      return;
    }
    const call = taskUpdateToolCall(update);
    if (!call) return;
    child.text = null;
    child.reasoning = null;
    const itemId = child.tools.get(call.call_id) ?? newId("child-tool");
    const item = toTimelineItem(call, { itemId });
    if (!item) return;
    if (call.status === "running") child.tools.set(call.call_id, itemId);
    else child.tools.delete(call.call_id);
    emit({ type: "timeline.item", sessionId: childId, item });
  }

  /**
   * Maps SDK `task` tool calls to provider-owned child sessions. The SDK
   * runs subagents in-process with no separate session handle; Paseo's
   * subagents track needs explicit session.opened (restoration "parent") +
   * timeline rows, so the provider owns that mapping. Each SDK call id gets
   * one child session; the running tool card carries the childSessionId.
   */
  function trackTaskToolCall(
    state: SessionState,
    event: Extract<CursorSDKMessage, { type: "tool_call" }>,
    item: ProviderTimelineItem,
  ): void {
    if (event.name !== "task") return;
    if (item.type !== "tool_call") return;
    let childId = state.taskChildren.get(event.call_id);
    const opened = !childId;
    if (!childId) {
      childId = newId("cursor-child");
      state.taskChildren.set(event.call_id, childId);
      const taskArgs = taskArgsOf(event.args);
      const child: ChildState = {
        id: childId,
        parentSessionId: state.id,
        toolCallId: item.callId,
        description: taskArgs.description ?? null,
        subAgentType: taskArgs.subagentType ?? null,
        status: "running",
        items: 0,
        text: null,
        reasoning: null,
        tools: new Map(),
      };
      children.set(childId, child);
      emit({
        type: "session.opened",
        sessionId: childId,
        parentSessionId: state.id,
        toolCallId: item.callId,
        capabilities: [],
        restoration: "parent",
        title: taskArgs.description ?? "Cursor subagent",
        description: taskArgs.prompt ?? undefined,
        cwd: state.config.cwd,
      });
      emit({ type: "session.ready", sessionId: childId });
      // Rewrite the parent tool card with the child link once the child exists.
      const subAgentDetail = {
        type: "sub_agent" as const,
        ...(taskArgs.subagentType
          ? { subAgentType: taskArgs.subagentType }
          : {}),
        ...(taskArgs.description ? { description: taskArgs.description } : {}),
        childSessionId: childId,
        log: "",
      };
      if (event.status === "error") {
        emit({
          type: "timeline.item",
          sessionId: state.id,
          item: {
            type: "tool_call",
            id: item.id,
            callId: item.callId,
            name: item.name,
            detail: subAgentDetail,
            status: "failed",
            error: toJsonValue(event.result),
          },
        });
      } else {
        emit({
          type: "timeline.item",
          sessionId: state.id,
          item: {
            type: "tool_call",
            id: item.id,
            callId: item.callId,
            name: item.name,
            detail: subAgentDetail,
            status: "running",
            error: null,
          },
        });
      }
    }
    if (!children.has(childId)) return;
    if (event.status === "running") {
      // The SDK repeats the running card; log the prompt once.
      if (opened) appendChildLog(childId, describeTaskArgs(event.args));
      const pending = state.pendingTaskUpdates.get(event.call_id);
      state.pendingTaskUpdates.delete(event.call_id);
      for (const update of pending ?? []) applyTaskUpdate(childId, update);
      return;
    }
    appendChildLog(
      childId,
      describeTaskResult(event.result, event.status === "error"),
    );
    finishChild(childId, event.status === "error" ? "failed" : "completed");
  }

  function finishChild(childId: string, status: "completed" | "failed"): void {
    const child = children.get(childId);
    if (!child || child.status !== "running") return;
    child.status = status;
    emit({
      type: "timeline.item",
      sessionId: childId,
      item: {
        type: "notification",
        id: newId("child-end"),
        level: status === "completed" ? "info" : "error",
        message:
          status === "completed" ? "Subagent finished" : "Subagent failed",
      },
    });
    children.delete(childId);
    emit({ type: "session.closed", sessionId: childId });
  }

  function appendChildLog(childId: string, line: string | null): void {
    if (!line) return;
    const child = children.get(childId);
    if (!child || child.status !== "running") return;
    child.items += 1;
    emit({
      type: "timeline.item",
      sessionId: childId,
      item: {
        type: "assistant_message",
        id: `${childId}:log:${child.items}`,
        text: line,
      },
    });
  }

  async function replayHistory(
    state: SessionState,
    store: CursorLocalAgentStore,
    agentId: string,
  ): Promise<void> {
    const publish = (item: ProviderTimelineItem | null): void => {
      if (item) emit({ type: "timeline.item", sessionId: state.id, item });
    };
    try {
      for await (const message of readCursorHistory(store, agentId, state.config.cwd)) {
        if (state.closed) return;
        const turn = turnOf(message.message);
        const userText = turn && message.includeUser ? userTextOf(turn.user) : null;
        const imageHints = turn && message.includeUser ? imageHintsOf(turn.user) : [];
        if (userText || imageHints.length > 0) {
          state.turnSeq += 1;
          const messageId = `user:${state.turnSeq}`;
          state.userMessageIds.push(messageId);
          publish({
            type: "user_message",
            id: newId("user"),
            text: [userText, ...imageHints].filter(Boolean).join("\n"),
            revertToken: { messageId },
          });
        }
        for (const step of turn?.steps ?? []) {
          const event = stepToSDKMessage(step);
          if (!event) continue;
          publish(toTimelineItem(event, { itemId: newId("history") }));
        }
      }
    } catch (error) {
      console.error(
        `cursor-sdk provider: history replay failed for ${agentId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async function closeAgent(
    state: SessionState,
    opts?: { keepProtection?: boolean },
  ): Promise<void> {
    state.backgroundWork?.close();
    state.backgroundWork = undefined;
    closeCodeMode(state);
    const agent = state.agent as
      (CursorAgent & { [Symbol.asyncDispose]?: () => Promise<void> }) | null;
    try {
      await agent?.[Symbol.asyncDispose]?.();
    } catch {
      state.agent?.close();
    }
    // Review-mode reopen passes keepProtection: the same agent is resumed
    // right after, and dropping protection in between would let retention
    // delete it mid-reopen.
    if (!opts?.keepProtection && state.protectedAgentId) {
      releaseAgent(stateRootFor(state.config), state.protectedAgentId);
      state.protectedAgentId = null;
    }
    state.agent = null;
  }

  /** Accept both SDK protobuf objects and their JSON form. */
  function turnOf(
    message: unknown,
  ): { user: unknown; steps: unknown[] } | null {
    if (
      message === null ||
      typeof message !== "object" ||
      Array.isArray(message)
    )
      return null;
    const record = message as Record<string, unknown>;
    const nested =
      (record["agentConversationTurn"] as
        Record<string, unknown> | undefined) ??
      (record["turn"] as Record<string, unknown> | undefined);
    const turn =
      nested !== null && typeof nested === "object" && !Array.isArray(nested)
        ? ((nested["value"] as Record<string, unknown> | undefined) ?? nested)
        : undefined;
    if (!turn || typeof turn !== "object" || Array.isArray(turn)) return null;
    const steps = Array.isArray(turn["steps"])
      ? (turn["steps"] as unknown[])
      : [];
    return { user: turn["userMessage"], steps };
  }

  function userTextOf(user: unknown): string | null {
    if (user === null || typeof user !== "object" || Array.isArray(user))
      return null;
    const text = Reflect.get(user, "text");
    if (typeof text !== "string" || text.length === 0) return null;
    const stripped = stripInjectedSystemPrompt(text);
    return stripped.length > 0 ? stripped : null;
  }

  /** Image attachments on a stored user message surface as text path hints. */
  function imageHintsOf(user: unknown): string[] {
    if (user === null || typeof user !== "object" || Array.isArray(user))
      return [];
    const context = Reflect.get(user, "selectedContext");
    if (
      context === null ||
      typeof context !== "object" ||
      Array.isArray(context)
    )
      return [];
    const images = Reflect.get(context, "selectedImages");
    if (!Array.isArray(images)) return [];
    const hints: string[] = [];
    for (const image of images) {
      if (typeof image === "string" && image.length > 0) {
        hints.push(`[image: ${image}]`);
        continue;
      }
      if (
        image !== null &&
        typeof image === "object" &&
        !Array.isArray(image)
      ) {
        const record = image as Record<string, unknown>;
        const path =
          (typeof record["path"] === "string" && record["path"]) ||
          (typeof record["filePath"] === "string" && record["filePath"]) ||
          (typeof record["url"] === "string" && record["url"]) ||
          null;
        hints.push(path ? `[image: ${path}]` : "[image]");
      }
    }
    return hints;
  }

  /**
   * Revert truncates the daemon-visible timeline to the referenced user
   * message by reopening the native agent around the surviving prefix.
   * The SDK has no rewind API; conversation history is append-only in the
   * local store. So: resolve the token to a message count, replay the
   * surviving prefix as a fresh native agent via follow-up sends is wrong
   * (it would re-execute), therefore the honest implementation is to close
   * the live runtime and resume a fresh agent, then replay only the prefix
   * history rows. Only "conversation" scope is supported; "files"/"both"
   * throw because the provider cannot restore file state.
   */
  async function revertSession(
    state: SessionState,
    input: Extract<ProviderInput, { type: "session.revert" }>,
  ): Promise<void> {
    if (input.scope !== "conversation") {
      throw new Error(
        `Cursor provider supports conversation revert only, not "${input.scope}"`,
      );
    }
    const token = revertTokenOf(input.token);
    if (!token) throw new Error("Cursor revert token is missing or malformed");
    const keep = state.userMessageIds.indexOf(token.messageId);
    if (keep === -1)
      throw new Error("Cursor revert target message is not in this session");
    // Drop the target message and everything after it from the daemon view.
    state.userMessageIds = state.userMessageIds.slice(0, keep);
    // The SDK cannot delete turns; close the live runtime so subsequent
    // prompts start from a resumed agent whose replayed history ends at the
    // surviving prefix. Provider-owned children of dropped turns are closed.
    for (const [childId, child] of [...children.entries()]) {
      if (child.parentSessionId === state.id) {
        children.delete(childId);
        emit({ type: "session.closed", sessionId: childId });
      }
    }
    cancelActiveTurn(state, false, "revert");
    await waitForPriorCancel(state);
    await closeAgent(state);
    // Re-create the native agent so the next prompt resumes cleanly; the
    // daemon replays prefix history from its own timeline store.
    const { Agent } = loadCursorSdk();
    const apiKey = await readKey(state.config);
    const store = await openStore(state.config);
    // Re-create honors the same tool restriction as openSession (tools are
    // not persisted by the SDK; the reverted runtime must re-apply them).
    const tools = sessionTools(state);
    state.agent = (await Agent.create({
      ...(apiKey ? { apiKey } : {}),
      model: resolveModelSelection(state),
      ...(tools ? { tools } : {}),
      ...(usesPaseoDelegation(state.config)
        ? { disallowedTools: ["task"] }
        : {}),
      local: localOptions(state, store),
      mcpServers: toMcpServers(state.config.mcpServers),
    })) as CursorAgent;
    protectSessionAgent(state);
    state.runtimeAutoReview = isAutoReviewMode(state.config.mode);
    state.pendingSystemPrompt = normalizeSystemPrompt(state.config.systemPrompt);
    if (state.config.persist) {
      emit({
        type: "session.persistence",
        sessionId: state.id,
        persistence: { version: 1, data: { agentId: state.agent.agentId } },
      });
    }
  }

  function revertTokenOf(token: unknown): { messageId: string } | null {
    if (token !== null && typeof token === "object" && !Array.isArray(token)) {
      const messageId = Reflect.get(token, "messageId");
      if (typeof messageId === "string" && messageId.length > 0)
        return { messageId };
    }
    return null;
  }

  /**
   * Archive closes the live runtime for every session persisted under the
   * given native agent id and drops provider-owned children. The durable
   * stored record stays resumable via Agent.resume on unarchive/restore.
   */
  async function archiveSession(
    persistence: ProviderPersistence,
  ): Promise<void> {
    const parsed = persistenceSchema.safeParse(persistence);
    if (!parsed.success)
      throw new Error("Cursor archive persistence is malformed");
    const agentId = parsed.data.data.agentId;
    for (const [id, saved] of dormant) {
      if (persistenceSchema.parse(saved.open.persistence).data.agentId !== agentId) continue;
      const opening = restoring.get(id);
      if (opening) {
        opening.interrupted = true;
        await opening.ready.catch(() => undefined);
      }
      forget(id);
      if (!sessions.has(id)) emit({ type: "session.closed", sessionId: id });
    }
    for (const [childId, child] of [...children.entries()]) {
      const parent = sessions.get(child.parentSessionId);
      if (parent?.agent?.agentId === agentId) {
        children.delete(childId);
        emit({ type: "session.closed", sessionId: childId });
      }
    }
    for (const [sessionId, state] of [...sessions.entries()]) {
      if (state.agent?.agentId !== agentId) continue;
      state.closed = true;
      cancelActiveTurn(state, false, "archive");
      await closeAgent(state).catch(() => undefined);
      sessions.delete(sessionId);
      emit({ type: "session.closed", sessionId });
    }
  }

  async function unarchiveSession(
    persistence: ProviderPersistence,
  ): Promise<void> {
    const parsed = persistenceSchema.safeParse(persistence);
    if (!parsed.success)
      throw new Error("Cursor unarchive persistence is malformed");
    // No-op by design: local store records are never deleted, so the next
    // session.open with this persistence resumes via Agent.resume.
  }

  function localOptions(state: SessionState, store: CursorLocalAgentStore) {
    const config = state.config;
    const agentId = config.env["PASEO_AGENT_ID"];
    const workspaceId = config.env["PASEO_WORKSPACE_ID"];
    const tracker = trackCursorBackgroundWork((jobs) => {
      if (agentId && workspaceId) onBackgroundWork?.({ sessionId: state.id, agentId, workspaceId, jobs });
    });
    state.backgroundWork = tracker;
    return {
      cwd: config.cwd,
      store,
      settingSources: ["project", "user", "plugins"],
      autoReview: isAutoReviewMode(config.mode),
      onConnectionStateChange: (change: CursorConnectionState) => acceptConnectionState(state, change),
      resourceProviderOptions: {
        ...sessionResourceProviderOptions(config.env),
        backgroundWorkRegistry: tracker.registry,
      },
    };
  }

  return {
    version: 1,
    capabilities,
    async send(input) {
      if (closed) throw new Error("Cursor connection is closed");
      try {
        await dispatch(input);
      } catch (error) {
        // Each input reports its own failure; one rejected operation must not
        // poison the operations that follow it.
        failed(input, error);
      }
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async close() {
      if (closed) return;
      for (const opening of restoring.values()) opening.interrupted = true;
      if (restoring.size) await Promise.allSettled([...restoring.values()].map(opening => opening.ready));
      for (const id of dormant.keys()) forget(id);
      // Abort in-flight turns and close provider-owned children while
      // listeners still receive events (emit() is suppressed once `closed`
      // is set). Cancels run in the background: teardown must not wait on a
      // stalled backend.
      for (const state of sessions.values()) {
        state.closed = true;
        cancelActiveTurn(state, false, "connection_close");
      }
      for (const childId of [...children.keys()]) {
        children.delete(childId);
        emit({ type: "session.closed", sessionId: childId });
      }
      closed = true;
      await Promise.all(
        [...sessions.values()].map((state) =>
          closeAgent(state).catch(() => undefined),
        ),
      );
      sessions.clear();
      children.clear();
      listeners.clear();
    },
  };
}

/** Pause after a failed catalog fetch (rate limit, outage) before calling again. */
const CATALOG_RETRY_MS = 30_000;

function failureMessage(
  classified: ClassifiedError,
  attemptMs: number,
): string {
  if (!isCapacityError(classified)) return classified.message;
  const minutes = Math.max(1, Math.round(attemptMs / 60_000));
  return `${classified.message}: the model's capacity on Cursor's side ran out after ${minutes} min. Try again later, compact the conversation, or switch models.`;
}

/**
 * Archive/unarchive operate on the provider's own session records, not the
 * daemon's agent record (which the daemon already handles). Local SDK
 * sessions live in the local SQLite store; the SDK exposes archive/unarchive as
 * cloud-only statics, so for local agents archive closes the live runtime
 * (sessions map entry + SDK handle) and persists the native agent id for
 * later restore. Unarchive is a no-op validation: the durable record is
 * still resumable via Agent.resume.
 */
function toCatalog(models: ProviderModel[]): ProviderCatalog {
  const fallback = models.length > 0 ? models : fallbackCatalog().models;
  return {
    models: fallback,
    modes: [...CURSOR_MODES],
    defaultModel: DEFAULT_CURSOR_MODEL,
    defaultMode: DEFAULT_CURSOR_MODE,
  };
}

function fallbackCatalog(): ProviderCatalog {
  return {
    models: [{ id: DEFAULT_CURSOR_MODEL, label: "Composer 2.5" }],
    modes: [...CURSOR_MODES],
    defaultModel: DEFAULT_CURSOR_MODEL,
    defaultMode: DEFAULT_CURSOR_MODE,
  };
}

function toAgentMode(mode: string | undefined): "agent" | "plan" {
  return mode === "plan" ? "plan" : "agent";
}

function omitServers(
  servers: Readonly<Record<string, ProviderMcpServerConfig>> | undefined,
  omitted: readonly string[],
): Record<string, ProviderMcpServerConfig> {
  return Object.fromEntries(Object.entries(servers ?? {}).filter(([name]) => !omitted.includes(name)));
}
