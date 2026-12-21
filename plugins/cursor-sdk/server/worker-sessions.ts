import type { ProviderConnection, ProviderEvent, ProviderInput } from "@getpaseo/plugin/server/provider";
import type { RecoverySession } from "./provider-worker-protocol.js";

type Listener = Parameters<ProviderConnection["onEvent"]>[0];

// Lives in the plugin, not in the disposable SDK worker. Keep launch options
// in memory only. Never journal prompts, tool calls, or timeline contents.
export class WorkerSessions {
  readonly listeners = new Set<Listener>();
  private readonly sessions = new Map<string, RecoverySession>();
  private readonly opening = new Map<string, RecoverySession>();
  private readonly turns = new Map<string, string>();
  private readonly children = new Set<string>();
  private readonly prompts = new Map<string, Set<string>>();
  private readonly changes = new Map<string, Extract<ProviderInput, { type: "session.configure" | "session.revert" }>>();

  recovery(): RecoverySession[] {
    return [...this.sessions.values()];
  }

  begin(input: ProviderInput): void {
    switch (input.type) {
      case "session.open":
        this.opening.set(input.sessionId, { open: { ...input, history: "skip" }, turnSeq: 0, userMessageIds: [] });
        break;
      case "session.prompt": {
        const ids = this.prompts.get(input.sessionId) ?? new Set<string>();
        ids.add(input.prompt.clientMessageId);
        this.prompts.set(input.sessionId, ids);
        break;
      }
      case "session.configure":
      case "session.revert":
        this.changes.set(input.requestId, input);
        break;
      case "session.close":
        this.sessions.delete(input.sessionId);
        break;
    }
  }

  rejected(input: ProviderInput): void {
    if (input.type === "session.prompt") this.prompts.get(input.sessionId)?.delete(input.prompt.clientMessageId);
    if (input.type === "session.open") this.opening.delete(input.sessionId);
    if ("requestId" in input) this.changes.delete(input.requestId);
  }

  private publish(event: ProviderEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  event(event: ProviderEvent): void {
    const id = "sessionId" in event ? event.sessionId : "";
    const saved = this.opening.get(id) ?? this.sessions.get(id);
    switch (event.type) {
      case "session.opened":
        if (event.parentSessionId) this.children.add(id);
        if (saved && event.persistence) saved.open.persistence = event.persistence;
        break;
      case "session.persistence":
        if (saved) saved.open.persistence = event.persistence;
        break;
      case "session.ready":
        if (saved) this.sessions.set(id, saved);
        this.opening.delete(id);
        break;
      case "session.closed":
        this.sessions.delete(id);
        this.opening.delete(id);
        this.children.delete(id);
        this.prompts.delete(id);
        this.turns.delete(id);
        break;
      case "session.config":
        if (saved) {
          const { model, mode, thinkingOption } = event.config;
          saved.open.config = { ...saved.open.config, model, mode, thinkingOption };
        }
        break;
      case "request.failed":
      case "request.completed": {
        for (const [key, session] of this.opening) {
          if (session.open.requestId === event.requestId) this.opening.delete(key);
        }
        const change = this.changes.get(event.requestId);
        this.changes.delete(event.requestId);
        if (!change || event.type === "request.failed") break;
        const session = this.sessions.get(change.sessionId);
        if (!session) break;
        if (change.type === "session.configure") {
          const config = session.open.config;
          config.settings = { ...config.settings, ...change.changes.settings };
        } else if (change.token && typeof change.token === "object" && "messageId" in change.token) {
          const index = session.userMessageIds.indexOf(String(change.token.messageId));
          if (index >= 0) session.userMessageIds.length = index;
        }
        break;
      }
      case "timeline.item":
        if (saved && event.item.type === "user_message" && event.item.id) {
          saved.userMessageIds.push(event.item.id);
          saved.turnSeq++;
        }
        break;
      case "session.prompt_result":
        this.prompts.get(id)?.delete(event.clientMessageId);
        if (event.result.type === "turn") this.turns.set(id, event.result.turnId);
        break;
      case "session.turn":
        if (event.state === "started") this.turns.set(id, event.turnId);
        else if (this.turns.get(id) === event.turnId) this.turns.delete(id);
        break;
    }
    this.publish(event);
  }

  lost(message: string): void {
    const error = { message: `${message}. Interrupted work was not retried. Check for partial changes before retrying.` };
    this.opening.clear();
    this.changes.clear();
    for (const [sessionId, ids] of this.prompts) {
      for (const clientMessageId of ids) {
        this.publish({ type: "session.prompt_result", sessionId, clientMessageId, result: { type: "failed", error } });
      }
    }
    this.prompts.clear();
    for (const [sessionId, turnId] of this.turns) {
      this.publish({ type: "session.turn", sessionId, turnId, state: "failed", error });
    }
    this.turns.clear();
    for (const sessionId of this.children) this.publish({ type: "session.closed", sessionId, error });
    this.children.clear();
    for (const [sessionId, saved] of this.sessions) {
      if (saved.open.config.persist && saved.open.persistence) continue;
      this.sessions.delete(sessionId);
      this.publish({ type: "session.runtime_failed", sessionId, error: { message: `${message}. This session has no persisted Cursor state; open a new session.` } });
    }
  }
}
