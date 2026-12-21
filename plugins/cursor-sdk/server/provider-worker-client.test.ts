import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { fork, type ChildProcess } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { build } from "esbuild";
import type { ProviderEvent, ProviderInput } from "@getpaseo/plugin/server/provider";
import type { createProviderWorker } from "./provider-worker-client.js";
import type { HostMessage, WorkerRequest } from "./provider-worker-protocol.js";
import type { CursorPluginSettings } from "./provider.js";

const bundle = await build({ entryPoints: ["server/provider-worker-client.ts"], bundle: true,
  format: "cjs", platform: "node", write: false, packages: "external" });
const mod = { exports: {} as { createProviderWorker: typeof createProviderWorker } };
new Function("module", "require", bundle.outputFiles[0]!.text)(mod, createRequire(import.meta.url));
const settings = { subscribe: () => () => {}, read: async () => ({ status: "ready", values: {}, revision: "1" }) } as unknown as CursorPluginSettings;
const connect = { versions: [1], capabilities: [] };

class Worker extends EventEmitter {
  connected = true;
  requests: WorkerRequest[] = [];
  send(message: HostMessage) {
    if (message.type !== "request") return;
    const { request, id } = message;
    this.requests.push(request);
    if (request.type === "send" && request.input.type === "session.prompt") return;
    this.emit("message", { type: "result", id, value: request.type === "connect" ? { version: 1, capabilities: [] } : undefined });
  }
  event(event: ProviderEvent) {
    this.emit("message", { type: "event", connectionId: 1, event });
  }
  kill() {
    this.connected = false;
    this.emit("exit", null, "SIGKILL");
  }
}

async function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const workers: Worker[] = [];
  const supervisor = mod.exports.createProviderWorker(settings, () => {}, () => {
    const worker = new Worker();
    workers.push(worker);
    return worker as unknown as ChildProcess;
  });
  t.after(() => supervisor.close());
  const conn = await supervisor.connect(connect);
  const events: ProviderEvent[] = [];
  conn.onEvent(e => events.push(e));
  return { workers, conn, events, supervisor };
}

const open: ProviderInput = { type: "session.open", requestId: "o", sessionId: "s", history: "replay",
  config: { cwd: "/tmp", env: {}, mcpServers: {}, settings: {}, persist: true } };
const prompt: ProviderInput = { type: "session.prompt", sessionId: "s", prompt: { delivery: "auto",
  clientMessageId: "p", input: { type: "message", content: [{ type: "text", text: "never replay me" }] } } };

test("worker loss fails an accepted turn once, rebinds metadata only, and ignores stale events", async t => {
  const { workers, conn, events } = await fixture(t);
  const first = workers[0]!;
  await conn.send(open);
  first.event({ type: "session.persistence", sessionId: "s", persistence: { version: 1, data: { agentId: "native" } } });
  first.event({ type: "session.ready", sessionId: "s", requestId: "o" });
  first.event({ type: "session.config", sessionId: "s", config: { model: "new", mode: "plan", models: [], modes: [], thinkingOptions: [] } });
  const sending = conn.send(prompt);
  await Promise.resolve();
  first.event({ type: "session.prompt_result", sessionId: "s", clientMessageId: "p", result: { type: "turn", turnId: "t" } });
  first.event({ type: "session.turn", sessionId: "s", turnId: "t", state: "started" });
  first.kill();
  await sending;
  first.event({ type: "session.turn", sessionId: "s", turnId: "t", state: "completed" });
  assert.deepEqual(events.filter(e => e.type === "session.turn").map(e => e.state), ["started", "failed"]);
  assert.match(JSON.stringify(events.at(-1)), /not retried/);
  await assert.rejects(conn.send(prompt), /recovering/);
  t.mock.timers.tick(501);
  const second = workers[1]!;
  assert.equal(second.requests.length, 1);
  const bind = second.requests[0]!;
  assert.equal(bind.type, "connect");
  const recovered = bind.recovery![0]!.open;
  assert.deepEqual(recovered.persistence?.data, { agentId: "native" });
  assert.equal(recovered.history, "skip");
  assert.equal(recovered.config.mode, "plan");
  assert.equal(JSON.stringify(bind).includes("never replay"), false);
  await conn.send({ type: "catalog", requestId: "new" });
  assert.equal(second.requests.length, 2);
});

test("a prompt lost before acceptance gets one failed result; volatile sessions never start fresh", async t => {
  const { workers, conn, events } = await fixture(t);
  await conn.send({ ...open, config: { ...open.config, persist: false } });
  workers[0]!.event({ type: "session.ready", sessionId: "s" });
  const sending = conn.send(prompt);
  await Promise.resolve();
  workers[0]!.kill();
  await sending;
  assert.deepEqual(events.map(e => e.type), ["session.ready", "session.prompt_result", "session.runtime_failed"]);
  t.mock.timers.tick(501);
  assert.deepEqual(workers[1]!.requests, [{ type: "connect", connectionId: 1, input: connect, recovery: [] }]);
});

test("closing a persisted session during backoff prevents it from being restored", async t => {
  const { workers, conn, events } = await fixture(t);
  await conn.send(open);
  workers[0]!.event({ type: "session.persistence", sessionId: "s", persistence: { version: 1, data: { agentId: "native" } } });
  workers[0]!.event({ type: "session.ready", sessionId: "s" });
  workers[0]!.kill();
  await conn.send({ type: "session.close", sessionId: "s", requestId: "close" });
  assert.equal(events.at(-1)?.type, "session.closed");
  t.mock.timers.tick(501);
  const bind = workers[1]!.requests[0]!;
  assert.equal(bind.type, "connect");
  assert.deepEqual(bind.recovery, []);
});

test("crash loops back off, open the circuit, allow one probe, and stop on shutdown", async t => {
  const { workers, conn, supervisor } = await fixture(t);
  for (const delay of [500, 1000, 2000, 4000, 60000]) {
    const count = workers.length;
    workers.at(-1)!.kill();
    await assert.rejects(conn.send(prompt), /recovering/);
    t.mock.timers.tick(delay - 1);
    assert.equal(workers.length, count);
    t.mock.timers.tick(2);
    assert.equal(workers.length, count + 1);
  }
  t.mock.timers.tick(61000);
  workers.at(-1)!.kill();
  t.mock.timers.tick(501);
  assert.equal(workers.length, 7);
  workers.at(-1)!.kill();
  await supervisor.close();
  t.mock.timers.tick(120000);
  assert.equal(workers.length, 7);
});

test("a real SIGKILL does not take down the plugin or its existing connection", { timeout: 10000 }, async t => {
  const root = await mkdtemp(path.join(tmpdir(), "cursor-worker-"));
  const entry = path.join(root, "worker.cjs");
  await build({ entryPoints: ["server/provider-worker.ts"], bundle: true, platform: "node", outfile: entry });
  const children: ChildProcess[] = [];
  const spawned = new EventEmitter();
  const supervisor = mod.exports.createProviderWorker(settings, () => {}, () => {
    const worker = fork(entry, [], { execArgv: [], stdio: ["ignore", "ignore", "inherit", "ipc"],
      env: { ...process.env, CURSOR_SDK_STATE_ROOT: root, CURSOR_PROVIDER_PLUGIN_DIR: process.cwd(), CURSOR_PROVIDER_DIAGNOSTICS_DIR: root } });
    children.push(worker);
    spawned.emit("spawn");
    return worker;
  });
  t.after(async () => {
    await supervisor.close();
    for (const worker of children) {
      if (worker.exitCode === null && worker.signalCode === null) await once(worker, "exit");
    }
    await rm(root, { recursive: true, force: true });
  });
  const conn = await supervisor.connect(connect);
  const restarted = once(spawned, "spawn");
  children[0]!.kill("SIGKILL");
  await restarted;
  const events: ProviderEvent[] = [];
  conn.onEvent(event => events.push(event));
  await conn.send({ type: "session.close", sessionId: "probe", requestId: "after" });
  assert.deepEqual(events, [{ type: "session.closed", sessionId: "probe" }]);
  assert.equal(children.length, 2);
  await conn.close();
});
