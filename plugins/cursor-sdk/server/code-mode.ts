// Code mode, as pi does it with MCP servers: the model reaches the session's
// MCP tools only through scripts (`await tools.mcp__paseo__list_agents({})`),
// and only what a script returns or prints goes back into the conversation.
//
// The Cursor SDK has no code mode. It takes in-process custom tools
// (`local.customTools`), served to the model as the `custom-user-tools` MCP
// server, so code mode is one such tool, `codemode`, and the servers it
// covers are left out of that send's `mcpServers`. pi's packages do the rest:
// `@earendil-works/pi-mcp` connects to the servers and shapes their tools,
// `@earendil-works/pi-codemode` runs scripts in a QuickJS VM in a worker
// thread with no capability beyond those tools, and writes the description,
// the namespace section and the `api()` discovery globals.
//
// Legacy SSE servers stay direct: pi-mcp speaks stdio and streamable HTTP.
// A server that fails to connect stays direct until it connects.
import type { CodemodeResult, CodemodeTool } from "@earendil-works/pi-codemode";
import type { DiscoveryCatalog, DiscoveryNamespace } from "@earendil-works/pi-codemode/discovery";
import type { McpClient } from "@earendil-works/pi-mcp";
import type { ProviderMcpServerConfig } from "@getpaseo/plugin/server/provider";
import { loadCodemode, loadPiMcp } from "./cursor-sdk-loader.js";
import type { CursorCustomTool, CursorCustomToolResult } from "./cursor-sdk-types.js";
import { CODEMODE_TOOL } from "./mapping.js";

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 600_000;
/** How long a turn waits for servers to connect before listing them as connecting. */
const CONNECT_WAIT_MS = 2_000;
/** How long a script's call or lookup waits for a connecting server, as in pi. */
const PENDING_WAIT_MS = 60_000;
const MEMORY_LIMIT_BYTES = 256 * 1024 * 1024;
const MAX_TEXT_CHARS = 60_000;

type ScriptableServer = Exclude<ProviderMcpServerConfig, { type: "sse" }>;
type ServerTool = CodemodeTool & { namespace: string };
interface Connected {
  client: McpClient;
  tools: ServerTool[];
  summary: string;
}
type ServerState =
  | { status: "connecting"; ready: Promise<Connected> }
  | { status: "ready"; server: Connected }
  | { status: "failed" };

export interface CodeModeTurn {
  tools: Record<string, CursorCustomTool>;
  /** Servers only code mode reaches this turn; leave them out of the send's `mcpServers`. */
  covered: string[];
}

export interface CodeMode {
  /** Changes when the servers, their credentials or the session's cwd change. */
  readonly key: string;
  turn(): Promise<CodeModeTurn>;
  close(): Promise<void>;
}

const NO_CODE_MODE: CodeModeTurn = { tools: {}, covered: [] };

export function scriptableServers(
  servers: Readonly<Record<string, ProviderMcpServerConfig>> | undefined,
): Record<string, ScriptableServer> {
  const out: Record<string, ScriptableServer> = {};
  for (const [name, server] of Object.entries(servers ?? {})) {
    if (server.type !== "sse") out[name] = server;
  }
  return out;
}

export function codeModeKey(servers: Record<string, ScriptableServer>, cwd: string): string {
  return JSON.stringify([cwd, Object.keys(servers).sort().map((name) => [name, servers[name]])]);
}

export function createCodeMode(servers: Record<string, ScriptableServer>, cwd: string): CodeMode {
  const names = Object.keys(servers);
  const states = new Map<string, ServerState>();
  /** `store()`/`load()` values, kept across scripts for the session. */
  const store: Record<string, unknown> = {};
  let closed = false;

  function connect(name: string): void {
    const ready = connectServer(name, servers[name]!, cwd);
    states.set(name, { status: "connecting", ready });
    ready.then(
      (server) => {
        if (closed || states.get(name)?.status !== "connecting") void server.client.close().catch(() => undefined);
        else states.set(name, { status: "ready", server });
      },
      () => {
        if (!closed) states.set(name, { status: "failed" });
      },
    );
  }

  function connected(): ServerTool[] {
    return names.flatMap((name) => {
      const state = states.get(name);
      return state?.status === "ready" ? state.server.tools : [];
    });
  }

  function catalog(): DiscoveryCatalog {
    const namespaces = names.flatMap((name): DiscoveryNamespace[] => {
      const state = states.get(name);
      if (state?.status === "ready") return [{ name: namespaceOf(name), description: state.server.summary }];
      return state?.status === "connecting" ? [{ name: namespaceOf(name), pending: true }] : [];
    });
    return { tools: connected().map(({ execute: _execute, ...tool }) => tool), namespaces };
  }

  /** Waits for a connecting server; a ready or failed one answers right away. */
  async function settle(namespace: string): Promise<void> {
    const state = states.get(names.find((name) => namespaceOf(name) === namespace) ?? "");
    if (state?.status !== "connecting") return;
    await Promise.race([state.ready.catch(() => undefined), delay(PENDING_WAIT_MS)]);
  }

  async function run(source: unknown, signal: AbortSignal | undefined): Promise<CursorCustomToolResult> {
    const codemode = await loadCodemode();
    let parsed: ReturnType<typeof codemode.parseCodemodeSource>;
    try {
      parsed = codemode.parseCodemodeSource(typeof source === "string" ? source : "");
    } catch (error) {
      return { content: [{ type: "text", text: errorMessage(error) }], isError: true };
    }
    const pending = catalog().namespaces.flatMap((namespace) => (namespace.pending ? [namespace.name] : []));
    const sandbox = new codemode.CodemodeSandbox({
      tools: connected(),
      globals: codemode.DISCOVERY_GLOBALS.map((name) => ({
        name,
        spread: true,
        execute: async (args: unknown) => {
          const named = codemode.namedNamespaces(catalog(), name, args as unknown[]);
          await Promise.all(named.map((namespace) => settle(namespace.name)));
          return codemode.discover(catalog(), name, args as unknown[]);
        },
      })),
      timeoutMs: Math.min(parsed.options.timeoutMs ?? DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS),
      memoryLimitBytes: MEMORY_LIMIT_BYTES,
    });
    try {
      const result = await sandbox.execute(parsed.code, {
        ...(signal ? { signal } : {}),
        store: { ...store },
        pendingNamespaces: pending,
        executePending: async (name, args, context) => {
          await settle(codemode.pendingNamespaceOf(name, pending) ?? "");
          const tool = codemode.findToolNamed(connected(), name);
          if (!tool) throw new Error(`No tool ${name}: its MCP server did not connect, or has no such tool`);
          return tool.execute(args, context);
        },
      });
      if (result.ok) {
        for (const key of result.storeWrites.delete) delete store[key];
        Object.assign(store, result.storeWrites.set);
      }
      return formatResult(result);
    } finally {
      await sandbox.close();
    }
  }

  return {
    key: codeModeKey(servers, cwd),
    async turn(): Promise<CodeModeTurn> {
      const codemode = await loadCodemode().catch(() => null);
      if (!codemode || closed) return NO_CODE_MODE;
      for (const name of names) {
        const status = states.get(name)?.status;
        if (status === undefined || status === "failed") connect(name);
      }
      const connecting = [...states.values()].flatMap((state) => (state.status === "connecting" ? [state.ready] : []));
      await Promise.race([Promise.allSettled(connecting), delay(CONNECT_WAIT_MS)]);
      const covered = names.filter((name) => states.get(name)?.status !== "failed");
      if (covered.length === 0) return NO_CODE_MODE;
      const section = codemode.codemodeSection({ tools: [], namespaces: catalog().namespaces }, 0);
      return {
        covered,
        tools: {
          [CODEMODE_TOOL]: {
            description: `${codemode.CODEMODE_DESCRIPTION}\n\nThe \`codemode\` section:\n${section ?? ""}`,
            inputSchema: {
              type: "object",
              properties: { code: { type: "string", description: "Raw JavaScript source." } },
              required: ["code"],
              additionalProperties: false,
            },
            annotations: { title: "Run JavaScript that calls MCP tools", openWorldHint: true },
            execute: (args, context) => run(args["code"], context.signal),
          },
        },
      };
    },
    async close() {
      if (closed) return;
      closed = true;
      const clients = [...states.values()].flatMap((state) => (state.status === "ready" ? [state.server.client] : []));
      states.clear();
      await Promise.allSettled(clients.map((client) => client.close()));
    },
  };
}

/** pi-mcp's `mcpNamespace`, needed before pi-mcp has loaded. */
function namespaceOf(server: string): string {
  return `mcp__${server.replace(/-/g, "_")}`;
}

/** pi's MCP tools for scripts: the whole `CallToolResult` (images included) without `_meta`, also when `isError`. */
async function connectServer(name: string, server: ScriptableServer, cwd: string): Promise<Connected> {
  const mcp = await loadPiMcp();
  const client = new mcp.McpClient({ name: "paseo-cursor-sdk", version: "1.0.0" });
  const transport =
    server.type === "stdio"
      ? new mcp.StdioTransport({
          command: server.command,
          ...(server.args ? { args: server.args } : {}),
          ...(server.env ? { env: server.env } : {}),
          cwd,
        })
      : new mcp.StreamableHttpTransport({ url: server.url, ...(server.headers ? { headers: server.headers } : {}) });
  try {
    const initialized = await client.connect(transport);
    const tools = await client.listTools({ timeoutMs: 15_000 });
    return {
      client,
      summary: mcp.mcpServerSummary(undefined, initialized.instructions),
      tools: tools.map((tool) => ({
        name: mcp.createMcpToolName(name, tool.name),
        namespace: mcp.mcpNamespace(name),
        description: tool.description?.trim() || tool.title || `MCP tool ${tool.name} from server ${name}`,
        inputSchema: mcp.normalizeMcpInputSchema(tool.inputSchema as Record<string, unknown>),
        outputSchema: mcp.createMcpResultSchema(tool.outputSchema as Record<string, unknown> | undefined),
        execute: async (args, { signal }) => {
          const { _meta, ...result } = await client.callTool(tool.name, (args ?? {}) as Record<string, unknown>, {
            signal,
            timeoutMs: MAX_TIMEOUT_MS,
          });
          return result;
        },
      })),
    };
  } catch (error) {
    await client.close().catch(() => undefined);
    throw new Error(`Could not connect to MCP server ${name}: ${errorMessage(error)}`);
  }
}

/** pi's layout: `text()` items, then the returned value, `console.*` lines in one block, then any error. */
export function formatResult(result: CodemodeResult): CursorCustomToolResult {
  const content: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [];
  const consoleLines: string[] = [];
  for (const item of result.output) {
    if (item.type === "image") content.push({ type: "image", data: item.data, mimeType: item.mimeType });
    else if (item.console) consoleLines.push(item.text);
    else content.push({ type: "text", text: truncate(item.text) });
  }
  if (result.ok && result.value !== undefined) {
    const value = typeof result.value === "string" ? result.value : (JSON.stringify(result.value, null, 2) ?? String(result.value));
    content.push({ type: "text", text: truncate(value) });
  }
  if (consoleLines.length > 0) {
    content.push({ type: "text", text: truncate(`<console_output>\n${consoleLines.join("\n")}\n</console_output>`) });
  }
  if (!result.ok) {
    const { error } = result;
    const head =
      error.kind === "script"
        ? (error.stack ?? `${error.name ?? "Error"}: ${error.message}`)
        : `Script ${error.kind === "sandbox" ? "sandbox failed" : error.kind === "timeout" ? "timed out" : "aborted"}: ${error.message}`;
    const calls =
      result.calls.length > 0
        ? `Tool calls made before the failure (they are not undone): ${result.calls.map((call) => `${call.name} (${call.status})`).join(", ")}`
        : "No tool calls were made.";
    content.push({ type: "text", text: `Script error:\n${head}\n\n${calls}` });
  }
  if (content.length === 0) content.push({ type: "text", text: "Script completed with no output." });
  return { content, ...(result.ok ? {} : { isError: true }) };
}

function truncate(text: string): string {
  if (text.length <= MAX_TEXT_CHARS) return text;
  return `${text.slice(0, MAX_TEXT_CHARS)}\n… ${text.length - MAX_TEXT_CHARS} more characters cut. Return less, or filter in the script.`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
