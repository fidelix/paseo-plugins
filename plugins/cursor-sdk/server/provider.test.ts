import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { build } from "esbuild";
import { createRequire } from "node:module";
import type { ProviderEvent, ProviderInput } from "@getpaseo/plugin/server/provider";
import type { createCursorProvider } from "./provider.js";

// Exercise the worker's real provider protocol with no SDK, store, auth, project
// discovery, network calls or diagnostics writes. Resolve .js imports as in the worker.
const bundle = await build({
  entryPoints: ["server/provider.ts"], bundle: true, write: false, platform: "node",
  format: "cjs", packages: "external",
  plugins: [{
    name: "offline",
    setup(ctx) {
      ctx.onLoad({ filter: /cursor-sdk-loader\.js$/ }, () => ({ contents: `
        export const loadCursorSdk = () => fixture.sdk;
        export const loadCursorSdkSqlite = () => ({ SqliteLocalAgentStore: { open: async () => fixture.store } });
        export const loadPiMcp = async () => fixture.piMcp;
        export const loadCodemode = async () => fixture.codemode;
      ` }));
      ctx.onLoad({ filter: /cursor-remote-commands\.ts$/ }, () => ({ contents: `
        export const createRemoteCommandSource = () => ({}), resolveRemoteCredentials = async () => undefined;
        export const insideGitRepo = () => false, toRemoteSlashEntries = () => [];
      ` }));
      ctx.onLoad({ filter: /cursor-commands\.ts$/ }, () => ({ contents: `
        export const discoverCursorSlashCatalog = async () => [], fallbackSlashCatalog = () => [];
        export const mergeRemoteSlashEntries = () => [], renderSlashPrompt = () => '', toProviderCommands = () => [];
      ` }));
      ctx.onLoad({ filter: /diagnostics\.ts$/ }, () => ({ contents: `
        export const beginTurnDiagnostics = () => new Proxy({}, {get: (_, name) => name === 'rotateTransport' ? fixture.rotate : () => {}});
        export const describeError = String;
      ` }));
    },
  }],
});
const load = new Function("module", "require", "fixture", bundle.outputFiles[0]!.text);
const text = (value: string) => ({ type: "assistant", message: { content: [{ type: "text", text: value }] } });
const tool = (status: string) => ({ type: "tool_call", name: "read", status, call_id: "t" });
const usage = { inputTokens: 100, cacheReadTokens: 98, cacheWriteTokens: 2, outputTokens: 3, totalTokens: 103 };
const end = { type: "usage", usage };
const stalled = "Agent turn stopped after repeated resume attempts made no progress";
const dropped = "Connection failed repeatedly";
const failed = (message: string) => ({ status: "error", error: { message } });
const finished = (result: string) => ({ status: "finished", result });
const checkpoint = { rootBlobId: "current" };

interface Script {
  events?: unknown[];
  result?: { status: string; result?: string; error?: { message: string }; usage?: typeof usage };
  reject?: Error;
  streamError?: Error;
  waitError?: Error;
}

// pi-mcp with one HTTP tool; stdio servers fail to connect.
const piMcp = {
  McpClient: class {
    async connect(transport: { stdio?: boolean }) {
      if (transport.stdio) throw new Error("spawn unused ENOENT");
      return { instructions: "Paseo agents." };
    }
    async listTools() { return [{ name: "list_agents", description: "List agents.", inputSchema: { type: "object" } }]; }
    async callTool() { return { content: [{ type: "text", text: "[]" }] }; }
    async close() {}
  },
  StdioTransport: class { stdio = true; },
  StreamableHttpTransport: class {},
  mcpServerSummary: (_description: unknown, instructions?: string) => instructions ?? "",
  createMcpToolName: (server: string, name: string) => `mcp__${server}__${name}`,
  mcpNamespace: (server: string) => `mcp__${server}`,
  normalizeMcpInputSchema: (schema: unknown) => schema,
  createMcpResultSchema: () => ({ type: "object" }),
};

async function exercise(t: TestContext, scripts: Script[], opts: {
  stale?: boolean; unchanged?: boolean; interrupt?: boolean; compact?: boolean; remote?: boolean; mode?: string;
  codeMode?: boolean; recover?: boolean;
} = {}) {
  const sends: unknown[][] = [], resumes: unknown[][] = [];
  const events: ProviderEvent[] = [];
  const agentId = "agent-fixture";
  let n = 0, cancels = 0, opens = 0, rotations = 0;
  let connectionChange: (event: { state: string; attempt?: number }) => void;
  const next = async () => {
    const id = `r${++n}`;
    const script = scripts.shift();
    if (!script) throw Error("Unexpected SDK call");
    if (script.reject) throw script.reject;
    return {
      id, agentId, status: script.result?.status ?? "error",
      async cancel() { cancels++; },
      async *stream() {
        for (const event of script.events ?? []) {
          if (event === "reset") {
            connectionChange({ state: "reconnecting", attempt: 1 });
            connectionChange({ state: "connected" });
            if (cancels) return;
          } else yield event;
        }
        if (script.streamError) throw script.streamError;
      },
      wait: async () => {
        if (script.waitError) throw script.waitError;
        return { id, ...script.result };
      },
    };
  };
  const agent = {
    agentId, close() {}, getUsage: async () => undefined, summarize: next,
    send(...args: unknown[]) { sends.push(args); return next(); },
    resumeTurn(...args: unknown[]) { assert.equal(rotations, 1); resumes.push(args); return next(); },
  };
  const mod = { exports: {} as { createCursorProvider: typeof createCursorProvider } };
  load(mod, createRequire(import.meta.url), {
    rotate() { rotations++; return "draining"; },
    piMcp,
    codemode: {
      CODEMODE_DESCRIPTION: "Run JavaScript.",
      codemodeSection: (catalog: { namespaces: Array<{ name: string; description?: string }> }) =>
        catalog.namespaces.map((namespace) => `- ${namespace.name}: ${namespace.description}`).join("\n"),
    },
    sdk: { Cursor: { models: { list: async () => [] } }, Agent: {
      create: async (options: { local: { onConnectionStateChange: typeof connectionChange } }) => {
        connectionChange = options.local.onConnectionStateChange;
        assert.ok(!opts.recover); return agent;
      },
      resume: async (id: string) => { assert.equal(id, agentId); opens++; return agent; },
    } },
    store: {
      agents: { get: async () => ({ agentId, status: "error", latestCheckpoint: opts.stale ? null : checkpoint }) },
      runs: { get: async () => ({ agentId, runId: "r1", status: "error", latestCheckpointRef: checkpoint,
        startCheckpointRef: opts.unchanged ? checkpoint : null }) },
    },
  });
  const settings = opts.codeMode === undefined ? undefined : {
    read: async () => ({ status: "ready", values: { codeMode: opts.codeMode }, revision: "1" }),
    subscribe: () => () => {},
  } as unknown as NonNullable<Parameters<typeof createCursorProvider>[0]>["settings"];
  const provider = mod.exports.createCursorProvider({ retry: { baseDelayMs: 1 }, ...(settings ? { settings } : {}) });
  const conn = await provider.connect({ versions: [1], capabilities: [] }, opts.recover ? [{
    open: { type: "session.open", sessionId: "s", requestId: "original", history: "skip",
      persistence: { version: 1, data: { agentId } },
      config: { cwd: process.cwd(), env: {}, model: "fixture-model", mode: "bypass", mcpServers: {}, settings: {}, persist: true } },
    turnSeq: 3, userMessageIds: ["user:1", "user:2", "user:3"],
  }] : []);
  t.after(() => conn.close());
  const send = (input: object) => conn.send({ sessionId: "s", requestId: "q", ...input } as ProviderInput);
  let done!: () => void;
  const terminal = new Promise<void>((resolve) => { done = resolve; });
  conn.onEvent((e) => {
    events.push(e);
    if (e.type === "session.turn" && e.state !== "started") done();
    if (opts.interrupt && e.type === "timeline.item" && e.item.type === "notification") {
      void send({ type: "session.interrupt" });
    }
  });
  if (opts.recover) {
    await send({ type: "session.can_stop_runtime" });
    assert.equal(opens, 0);
    await Promise.all(["a", "b"].map(requestId => send({ type: "session.configure", requestId, changes: {} })));
    assert.equal(opens, 1);
    assert.equal(events.filter(e => e.type === "request.completed").length, 2);
    assert.equal(events.some(e => e.type === "session.ready" || e.type === "session.opened" || e.type === "timeline.item"), false);
    assert.equal(sends.length + resumes.length, 0);
  } else await send({ type: "session.open", history: "skip", config: {
    cwd: process.cwd(), env: {}, model: "fixture-model", mode: opts.mode ?? "bypass", systemPrompt: "stable",
    mcpServers: {
      fixture: { type: "stdio", command: "unused" },
      ...(opts.remote ? { paseo: { type: "http", url: "http://127.0.0.1:1/mcp/agents" } } : {}),
    },
  } });
  assert.equal(events.some(e => e.type === "session.ready"), !opts.recover, JSON.stringify(events));
  await send({ type: "session.prompt", prompt: { clientMessageId: "p", input: {
    type: "message", content: [{ type: "text", text: opts.compact ? "/compact" : "hello" }],
  } } });
  await terminal;
  const items = events.flatMap(e => e.type === "timeline.item" ? [e.item] : []);
  const replies = new Map(items.flatMap(i => i.type === "assistant_message" ? [[i.id, i.text] as const] : []));
  const turns = events.filter(e => e.type === "session.turn" && e.state !== "started");
  assert.equal(turns.length, 1);
  return { sends, resumes, cancels, items, replies: [...replies.values()],
    state: events.flatMap(e => e.type === "session.turn" ? [e.state] : []).at(-1),
    usage: events.flatMap(e => e.type === "session.usage" ? [e.usage] : []).at(-1),
  };
}

test("goal and tools after usage: keep progress, exact replays only, reconcile final text", async t => {
  const out = await exercise(t, [{ events: [text("first"), end, text("fi"), text("rst"), end,
    { type: "user", message: { content: [{ type: "text", text: '<system_notification source="goal">' }] } },
    { type: "thinking", text: "working" }, text("second"), end, text("sec"), end,
    tool("running"), tool("completed"), tool("running"), tool("completed"), text("fin"), end],
    result: finished("final") }]);
  assert.deepEqual(out.replies, ["first", "second", "sec", "final"]);
  assert.equal(out.items.filter(i => i.type === "tool_call").length, 2);
  assert.ok(out.items.some(i => i.type === "reasoning"));
  assert.equal(out.state, "completed");
});

test("code mode: Bypass reaches connected servers only through codemode; elsewhere every server stays direct", async t => {
  type Sent = { local: { customTools: Record<string, { description?: string }> }; mcpServers?: Record<string, unknown> };
  const sent = (out: { sends: unknown[][] }) => out.sends[0]![1] as Sent;
  const bypass = sent(await exercise(t, [{ result: finished("ok") }], { remote: true }));
  assert.deepEqual(Object.keys(bypass.local.customTools), ["codemode"]);
  assert.match(bypass.local.customTools["codemode"]!.description ?? "", /- mcp__paseo: Paseo agents\./);
  assert.deepEqual(Object.keys(bypass.mcpServers ?? {}), ["fixture"]);
  const stdioOnly = sent(await exercise(t, [{ result: finished("ok") }]));
  assert.deepEqual(stdioOnly.local, { customTools: {} });
  assert.deepEqual(Object.keys(stdioOnly.mcpServers ?? {}), ["fixture"]);
  for (const opts of [{ mode: "auto-review" }, { codeMode: false }]) {
    const direct = sent(await exercise(t, [{ result: finished("ok") }], { remote: true, ...opts }));
    assert.deepEqual(direct.local, { customTools: {} });
    assert.deepEqual(Object.keys(direct.mcpServers ?? {}), ["fixture", "paseo"]);
  }
  const on = sent(await exercise(t, [{ result: finished("ok") }], { remote: true, codeMode: true }));
  assert.deepEqual(Object.keys(on.local.customTools), ["codemode"]);
});

test("worker replacement lazily resumes once, skips history and continues message IDs", async t => {
  const out = await exercise(t, [{ result: finished("ok") }], { recover: true });
  assert.equal(out.sends.length, 1);
  assert.equal(out.resumes.length, 0);
  assert.equal(out.items.find(item => item.type === "user_message")?.id, "user:4");
});

test("do not repeat a terminal result composed of two visible turns", async t => {
  const out = await exercise(t, [{ events: [text("one"), end, text("two"), end], result: finished("onetwo") }]);
  assert.deepEqual(out.replies, ["one", "two"]);
});

test("resume once with the same model and tools, no injected message, and distinct usage totals", async t => {
  const out = await exercise(t, [
    { events: [text("draft"), end, tool("completed"), text("changed"), end, { type: "status", status: "ERROR" }],
      result: { ...failed(stalled), usage: { ...usage, inputTokens: 200, cacheReadTokens: 196 } } },
    { events: [tool("running"), tool("completed"), end], result: { ...finished("done"), usage } },
  ]);
  assert.equal(out.sends.length, 1);
  assert.match(String(out.sends[0]![0]), /stable.*hello/s);
  assert.equal(out.resumes.length, 1);
  assert.equal(out.resumes[0]!.length, 1);
  const sent = out.sends[0]![1] as Record<string, unknown>;
  const resumed = out.resumes[0]![0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(resumed).sort(), ["local", "mcpServers", "model", "onDelta"]);
  for (const k of ["model", "mcpServers", "local"]) {
    assert.ok(sent[k]);
    assert.equal(resumed[k], sent[k]);
  }
  assert.deepEqual(out.replies, ["draft", "changed", "done"]);
  assert.equal(out.items.filter(i => i.type === "tool_call").length, 1);
  assert.equal(out.usage?.inputTokens, 300);
  assert.equal(out.usage?.cachedInputTokens, 294);
  assert.equal(out.state, "completed");
});

for (const [name, script] of Object.entries({
  exhausted: { result: failed(stalled) },
  refused: { reject: new Error("resume_not_interrupted") },
  busy: { reject: Object.assign(new Error("agent busy"), { code: "agent_busy", isRetryable: true }) },
})) test(`connection recovery ${name}: surface error without retrying send`, async t => {
  const out = await exercise(t, [{ events: [text("draft"), end], result: failed(dropped) }, script]);
  assert.equal(out.state, "failed");
  assert.equal(out.sends.length, 1);
  assert.equal(out.resumes.length, 1);
  assert.ok(out.items.some(i => i.type === "notification" && /recovery failed/.test(i.message)));
});

for (const [name, script] of Object.entries({
  stream: { streamError: new Error(stalled) }, wait: { waitError: new Error("[unavailable] lost") },
  returned: { result: failed("[unavailable] lost") },
})) test(`${name} error after usage is not success or an invitation to resend`, async t => {
  const out = await exercise(t, [{ events: [text("draft"), end], ...script }]);
  assert.equal(out.sends.length, 1);
  assert.equal(out.resumes.length, 0);
  assert.equal(out.state, "failed");
});

for (const option of ["stale", "unchanged", "pendingTool", "compact", "interrupt"] as const) {
  test(`no recovery on ${option}`, async t => {
    const out = await exercise(t, [{ events: [end, ...(option === "pendingTool" ? [tool("running")] : [])],
      result: failed(stalled) }], { [option]: true });
    assert.equal(out.resumes.length, 0);
    assert.equal(out.state, option === "interrupt" ? "canceled" : "failed");
  });
}

test("exhausted HTTP/2 reset can resume one verified checkpoint but never resends", async t => {
  const reset = { status: "error", error: { code: "internal", message: "Stream closed with error code NGHTTP2_INTERNAL_ERROR" } };
  const out = await exercise(t, [
    { events: [tool("running"), tool("completed"), text("draft")], result: reset },
    { result: finished("done") },
  ]);
  assert.equal(out.state, "completed");
  assert.equal(out.sends.length, 1);
  assert.equal(out.resumes.length, 1);
  for (const script of [
    { result: reset, events: [tool("running")] },
    { result: { ...reset, error: { ...reset.error, message: "unrelated internal error" } } },
    { streamError: Object.assign(new Error(reset.error.message), { code: "internal" }) },
  ]) {
    const failed = await exercise(t, [script]);
    assert.equal(failed.state, "failed");
    assert.equal(failed.sends.length, 1);
    assert.equal(failed.resumes.length, 0);
  }
});

test("even a silent run is not safe to send again", async t => {
  const out = await exercise(t, [{ result: failed("[unavailable] disconnected") }]);
  assert.equal(out.state, "failed");
  assert.equal(out.sends.length, 1);
  assert.equal(out.resumes.length, 0);
});

test("a rejected send can still retry before acceptance", async t => {
  const out = await exercise(t, [{ reject: new Error("[unavailable] rejected") }, { result: finished("ok") }]);
  assert.equal(out.state, "completed");
  assert.equal(out.sends.length, 2);
  assert.equal(out.sends[0]![0], out.sends[1]![0]);
});

test("near-identical answers across resets without usage stop as failed and retain the latest revision", async t => {
  const draft = Array.from({ length: 130 }, (_, i) => `project-${i} completed`).join(" ");
  const last = draft + " Remaining approval: third.";
  const out = await exercise(t, [{ events: [text(draft), "reset", text(draft + " Second."), "reset", text(last), "reset"],
    waitError: Error("must not wait") }]);
  assert.equal(out.cancels, 1);
  assert.equal(out.sends.length, 1);
  assert.equal(out.resumes.length, 0);
  assert.equal(out.state, "failed");
  assert.equal(out.replies.at(-1), last);
  assert.ok(out.items.some(item => item.type === "notification" && item.level === "warning" && /incomplete/.test(item.message)));
});

test("a third draft at terminal reset does not start a fourth generation", async t => {
  const draft = Array.from({ length: 130 }, (_, i) => `item ${i} unchanged`).join(" ");
  const out = await exercise(t, [{ events: [text(draft), "reset", text(draft + " revision"), "reset", text(draft + " latest")],
    result: failed(dropped) }]);
  assert.equal(out.state, "failed");
  assert.equal(out.resumes.length, 0);
  assert.equal(out.cancels, 0);
  assert.equal(out.replies.at(-1), draft + " latest");
});

test("real progress between similar reset drafts keeps the turn running", async t => {
  const draft = "Here is an important update on the work. ".repeat(30);
  const out = await exercise(t, [{ events: [text(draft), "reset", text(draft), "reset", tool("completed"), text(draft), "reset"],
    result: finished("done") }]);
  assert.equal(out.cancels, 0);
  assert.equal(out.state, "completed");
});

test("failed checkpoint keeps the latest streamed draft and warns without publishing it twice", async t => {
  const out = await exercise(t, [{ events: [text("first")], result: failed(dropped) },
    { events: [text("last draft")], result: failed(dropped) }]);
  assert.equal(out.state, "failed");
  assert.deepEqual(out.replies, ["first", "last draft"]);
  assert.ok(out.items.some(item => item.type === "notification" && /incomplete/.test(item.message)));
});

test("cancel an exact replay loop without losing the delivered answer or resending", async t => {
  const out = await exercise(t, [{ events: [text("done"), end, text("done"), end,
    text("do"), text("ne"), end], waitError: Error("must not wait for reconnect") }]);
  assert.equal(out.cancels, 1);
  assert.equal(out.sends.length, 1);
  assert.equal(out.state, "completed");
  assert.deepEqual(out.replies, ["done"]);
});
