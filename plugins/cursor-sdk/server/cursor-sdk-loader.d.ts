// Types for the runtime loader (cursor-sdk-loader.js). Kept separate so the
// daemon's plugin compiler never sees an @cursor/sdk type import in TS
// sources. Values flowing through loadCursorSdk() are typed structurally via
// cursor-sdk-types.ts, not via the SDK's own .d.ts.
export interface CursorSdkModule {
  Agent: {
    create(options: Record<string, unknown>): Promise<unknown>;
    resume(agentId: string, options?: Record<string, unknown>): Promise<unknown>;
    messages: {
      list(
        agentId: string,
        options?: Record<string, unknown>,
      ): Promise<Array<{ type: string; message: unknown }>>;
    };
  };
  Cursor: {
    models: {
      list(options?: Record<string, unknown>): Promise<unknown>;
    };
    auth: {
      login(options?: Record<string, unknown>): Promise<{
        apiKey?: string;
        email?: string;
        apiKeyExpiresAtMs?: number;
      }>;
      status(options?: Record<string, unknown>): Promise<
        | { status: "logged-out" }
        | { status: "logged-in"; backendUrl?: string; email?: string; apiKeyExpiresAtMs?: number }
      >;
      logout(options?: Record<string, unknown>): Promise<void>;
    };
  };
}

export interface CursorSdkSqliteModule {
  SqliteLocalAgentStore: {
    open(options: { workspaceRef: string; stateRoot?: string }): Promise<CursorLocalAgentStore>;
  };
}

/**
 * Structural subset of the SDK's `LocalAgentStore` (store/local-agent-store.d.ts).
 * `rootBlobId` is the mapped document; `blobId` is the on-disk JSON.
 */
export interface CursorCheckpointRef {
  rootBlobId?: string;
  blobId?: string;
}

export interface CursorLocalAgentStore {
  /**
   * Read by the SDK's store adapters at Agent.create/resume time: when
   * exactly `false`, the SDK never appends run events (the durable
   * `run_events` log). Live streaming is unaffected; the plugin replays
   * history from checkpoints, not run events. Mutating the opened store is
   * enough — adapters built afterwards pick the value up.
   */
  persistRunEvents?: boolean;
  agents: {
    get(input: { agentId: string }): Promise<CursorLocalAgentDocument | null>;
    update(input: { agent: CursorLocalAgentDocument }): Promise<unknown>;
    /**
     * Deletes the agent rows matching the filter (an empty filter matches
     * every agent) and cascades to their runs, run events, and checkpoint
     * blobs. Throws when nothing matches or when an agent's active run is
     * not terminal.
     */
    delete(input: {
      filter: { agentIds?: readonly string[]; cwd?: string };
    }): Promise<void>;
    /** Agents sorted by updatedAt descending, paged by an opaque cursor. */
    list(input?: {
      filter?: { cursor?: string; limit?: number; cwd?: string };
    }): Promise<{ items: CursorLocalAgentDocument[]; nextCursor?: string }>;
  };
  runs: {
    get(input: { agentId: string; runId: string }): Promise<CursorLocalAgentRunDocument | null>;
    update(input: { run: CursorLocalAgentRunDocument }): Promise<unknown>;
  };
  checkpoints?: {
    get(input: { agentId: string; blobId: string }): Promise<Uint8Array | null>;
  };
  dispose?(): Promise<void>;
}

export interface CursorLocalAgentDocument {
  agentId: string;
  cwd: string;
  status: "idle" | "running" | "error" | "archived";
  activeRunId?: string | null;
  updatedAt: number;
  latestCheckpoint?: CursorCheckpointRef | null;
  [key: string]: unknown;
}

export interface CursorLocalAgentRunDocument {
  runId: string;
  agentId: string;
  status: "queued" | "running" | "finished" | "error" | "cancelled" | "expired";
  updatedAt: number;
  endedAt?: number | null;
  startCheckpointRef?: CursorCheckpointRef | null;
  latestCheckpointRef?: CursorCheckpointRef | null;
  [key: string]: unknown;
}

/** pi's packages, imported at runtime by `loadCodemode()` and `loadPiMcp()`. */
export type CodemodeModule = typeof import("@earendil-works/pi-codemode") &
  typeof import("@earendil-works/pi-codemode/discovery");
export type PiMcpModule = typeof import("@earendil-works/pi-mcp");

declare const loadCursorSdk: () => CursorSdkModule;
declare const loadCursorSdkSqlite: () => CursorSdkSqliteModule;
declare const loadPiMcp: () => Promise<PiMcpModule>;
declare const loadCodemode: () => Promise<CodemodeModule>;

declare const cursorPluginDirectory: () => string;

export { cursorPluginDirectory, loadCodemode, loadCursorSdk, loadCursorSdkSqlite, loadPiMcp };
