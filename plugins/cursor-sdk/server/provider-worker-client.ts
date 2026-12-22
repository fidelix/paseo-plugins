import { fork, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import type { ProviderConnectRequest, ProviderRegistration } from "@getpaseo/plugin/server/provider";
import { cursorPluginDirectory } from "./cursor-sdk-loader.js";
import type { CursorPluginSettings } from "./provider.js";
import type { BackgroundWorkUpdate } from "./background-work.js";
import type { ConnectionInfo, HostMessage, WorkerMessage, WorkerRequest } from "./provider-worker-protocol.js";
import { WorkerSessions } from "./worker-sessions.js";

function spawnWorker(): ChildProcess {
  const pluginDir = cursorPluginDirectory();
  const entry = path.join(pluginDir, "dist", "provider-worker.cjs");
  if (!existsSync(entry)) {
    throw new Error("Cursor provider worker is missing. Run npm run build:worker in the plugin directory.");
  }
  const env: NodeJS.ProcessEnv = { ...process.env, CURSOR_PROVIDER_PLUGIN_DIR: pluginDir };
  delete env["ELECTRON_RUN_AS_NODE"];
  return fork(entry, [], {
    execPath: env["CURSOR_PROVIDER_NODE"] || "node",
    execArgv: [],
    env,
    // V8 binary formats can differ between the desktop helper and Node.
    serialization: "json",
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
}

type Connection = {
  id: number;
  input: ProviderConnectRequest;
  sessions: WorkerSessions;
  binding?: Promise<ConnectionInfo>;
};

export function createProviderWorker(
  settings: CursorPluginSettings,
  onBackgroundWork: (update: BackgroundWorkUpdate) => void,
  spawn = spawnWorker,
): { connect: ProviderRegistration["connect"]; close(): Promise<void> } {
  const connections = new Map<number, Connection>();
  const jobs = new Map<string, BackgroundWorkUpdate>();
  const pending = new Map<number, {
    resolve(value?: ConnectionInfo): void;
    reject(error: Error): void;
    prompt: boolean;
  }>();
  let nextId = 0;
  let child: ChildProcess | undefined;
  let unsubscribe: (() => void) | undefined;
  let closing = false;
  let failures = 0;
  let started = 0;
  let retryAt = 0;
  let timer: NodeJS.Timeout | undefined;

  function schedule(error: Error): void {
    if (closing) return;
    failures++;
    const delay = failures >= 5 ? 60_000 : 500 * 2 ** (failures - 1);
    retryAt = Date.now() + delay;
    console.error(`${error.message}; Cursor worker ${failures >= 5 ? "circuit open" : "backoff"} for ${delay}ms`);
    if (!connections.size) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (closing || !connections.size) return;
      retryAt = 0;
      try { start(); } catch { /* start scheduled the next probe */ }
    }, delay);
    // Keep the supervisor alive through backoff while callers still hold a binding.
  }

  function lost(worker: ChildProcess, error: Error): void {
    if (child !== worker) return;
    child = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    if (Date.now() - started >= 60_000) failures = 0;
    schedule(error);
    for (const connection of connections.values()) {
      connection.binding = undefined;
      if (!closing) connection.sessions.lost(error.message);
    }
    for (const request of pending.values()) {
      // A prompt has already received a result or lost() just failed it.
      // Rejecting its transport too could cause the host to redeliver it.
      if (request.prompt && !closing) request.resolve();
      else request.reject(error);
    }
    pending.clear();
    for (const update of jobs.values()) onBackgroundWork({ ...update, jobs: [] });
    jobs.clear();
  }

  function post(worker: ChildProcess, message: HostMessage): void {
    if (worker !== child || !worker.connected) return;
    worker.send(message, () => undefined);
  }

  function start(): ChildProcess {
    if (closing) throw new Error("Cursor provider worker is shutting down");
    if (child) return child;
    if (Date.now() < retryAt) {
      throw new Error(`Cursor worker recovering; retry in ${Math.ceil((retryAt - Date.now()) / 1000)}s`);
    }
    clearTimeout(timer);
    let worker: ChildProcess;
    try { worker = spawn(); } catch (error) {
      schedule(error instanceof Error ? error : new Error(String(error)));
      throw error;
    }
    started = Date.now();
    child = worker;
    worker.once("error", (error) => {
      lost(worker, new Error(`Cursor provider worker error: ${error.message}. Check CURSOR_PROVIDER_NODE (standalone Node.js 22.19+).`));
      worker.kill();
    });
    worker.once("exit", (code, signal) => {
      lost(worker, new Error(`Cursor provider worker pid ${worker.pid} exited (${signal ?? code})`));
    });
    worker.once("disconnect", () => {
      // Node can deliver disconnect just before exit. Prefer the exit signal
      // for diagnostics, but don't leave a live worker with broken IPC.
      setTimeout(() => {
        if (worker !== child) return;
        worker.kill();
        lost(worker, new Error(`Cursor provider worker pid ${worker.pid} disconnected`));
      }, 250).unref();
    });
    worker.on("message", (message: WorkerMessage) => {
      if (child !== worker) return;
      switch (message.type) {
        case "result": {
          const request = pending.get(message.id);
          pending.delete(message.id);
          if (message.error !== undefined) request?.reject(new Error(message.error));
          else request?.resolve(message.value);
          break;
        }
        case "event":
          connections.get(message.connectionId)?.sessions.event(message.event);
          break;
        case "background-work":
          if (message.update.jobs.length) jobs.set(message.update.sessionId, message.update);
          else jobs.delete(message.update.sessionId);
          onBackgroundWork(message.update);
          break;
        case "settings.read":
          void settings.read().then(
            (state) => post(worker, { type: "settings.result", id: message.id, state }),
            () => post(worker, { type: "settings.result", id: message.id, state: null }),
          );
          break;
      }
    });
    unsubscribe = settings.subscribe((state) => post(worker, { type: "settings.changed", state }));
    // Rebind transports immediately so retention can protect every idle agent.
    // The provider defers SDK opens until an operation actually needs them.
    for (const connection of connections.values()) {
      void bind(worker, connection).catch((error) => {
        if (child === worker && connections.has(connection.id)) console.error(`Cursor rebind failed: ${error.message}`);
      });
    }
    return worker;
  }

  function request(worker: ChildProcess, input: WorkerRequest): Promise<ConnectionInfo | undefined> {
    if (worker !== child || !worker.connected) return Promise.reject(new Error("Cursor provider worker is disconnected"));
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, prompt: input.type === "send" && input.input.type === "session.prompt" });
      const message: HostMessage = { type: "request", id, request: input };
      try {
        worker.send(message, (error) => {
          if (!error || !worker.connected || child !== worker) return;
          // Delivery is ambiguous. Retire this generation rather than let a
          // potentially accepted prompt look safe to send again.
          lost(worker, new Error(`Cursor worker IPC failed: ${error.message}`));
          worker.kill();
        });
      } catch (error) {
        pending.delete(id);
        reject(error);
      }
    });
  }

  function bind(worker: ChildProcess, connection: Connection): Promise<ConnectionInfo> {
    return connection.binding ??= request(worker, {
      type: "connect", connectionId: connection.id, input: connection.input, recovery: connection.sessions.recovery(),
    }).then((info) => {
      if (!info) throw new Error("Cursor provider worker did not return connection information");
      return info;
    }).catch((error) => {
      if (worker === child) connection.binding = undefined;
      throw error;
    });
  }

  return {
    async connect(input) {
      const worker = start();
      const id = ++nextId;
      const sessions = new WorkerSessions();
      const connection: Connection = { id, input, sessions };
      const info = await bind(worker, connection);
      if (closing || child !== worker) throw new Error("Cursor worker disconnected during connect");
      connections.set(id, connection);
      return {
        ...info,
        async send(input) {
          if (!connections.has(id)) throw new Error("Cursor connection is closed");
          if (input.type === "session.close" && !child?.connected) {
            // An idle session may be archived during backoff. Don't resurrect
            // its reservation when the replacement worker arrives.
            sessions.event({ type: "session.closed", sessionId: input.sessionId });
            return;
          }
          const current = start();
          await bind(current, connection);
          if (closing || !connections.has(id) || current !== child || !current.connected) throw new Error("Cursor connection is closed");
          sessions.begin(input);
          try {
            await request(current, { type: "send", connectionId: id, input });
          } catch (error) {
            sessions.rejected(input);
            throw error;
          }
        },
        onEvent(listener) {
          sessions.listeners.add(listener);
          return () => sessions.listeners.delete(listener);
        },
        async close() {
          if (!connections.delete(id)) return;
          if (!connections.size) clearTimeout(timer);
          sessions.listeners.clear();
          const current = child;
          if (!current || !connection.binding) return;
          const bound = await connection.binding.catch(() => undefined);
          if (current === child && bound) await request(current, { type: "close", connectionId: id });
        },
      };
    },
    async close() {
      closing = true;
      clearTimeout(timer);
      const worker = child;
      if (!worker) return;
      const stop = setTimeout(() => worker.kill("SIGKILL"), 3_000);
      stop.unref();
      try {
        await request(worker, { type: "shutdown" });
      } catch {
        // A dead worker has already released its resources.
      } finally {
        clearTimeout(stop);
        worker.kill();
      }
    },
  };
}
