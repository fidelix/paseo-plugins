import type { CursorSDKMessage, CursorTokenUsage } from "./cursor-sdk-types.js";

interface Reply {
  id: string;
  text: string;
}

// Compare only substantial prose at transport boundaries. Ignore URL boilerplate
// and require both shared vocabulary and word order. Never discard a revision.
function repeatedDraft(a: string, b: string): boolean {
  if (Math.min(a.length, b.length) < 600 || Math.min(a.length, b.length) < Math.max(a.length, b.length) * 0.85) return false;
  if (a === b) return true;
  const words = (s: string) => s.slice(0, 32000).toLowerCase().replace(/https?:\/\/[^\s)]+/g, " ").match(/[\p{L}\p{N}]+/gu) ?? [];
  const left = words(a), right = words(b);
  const overlap = (x: Set<string>, y: Set<string>) => {
    let common = 0;
    for (const word of x) if (y.has(word)) common++;
    return 2 * common / (x.size + y.size);
  };
  const pairs = (tokens: string[]) => new Set(tokens.slice(1).map((word, i) => `${tokens[i]} ${word}`));
  return Math.min(left.length, right.length) >= 100 &&
    overlap(new Set(left), new Set(right)) >= 0.74 && overlap(pairs(left), pairs(right)) >= 0.35;
}

/** One Paseo turn, including any checkpoint continuation. Never sent to Cursor. */
export class TurnDelivery {
  private current = "";
  private currentId?: string;
  private previous?: Reply;
  private recentText = "";
  private readonly calls = new Map<string, { id: string; done: boolean }>();
  private readonly newId: (prefix: string) => string;
  private readonly publish: (reply: Reply) => void;
  replays = 0;
  private lastResetDraft?: string;
  private similarResets = 0;

  /** SDK reconnects may have no usage event. Do not compare fragments within
   * one stream, or cross tool, goal, user, or summary boundaries. */
  interrupted(): boolean {
    const draft = this.current.trim();
    this.boundary();
    if (!draft || this.pendingTool) return false;
    this.similarResets = this.lastResetDraft && repeatedDraft(this.lastResetDraft, draft)
      ? this.similarResets + 1 : 0;
    this.lastResetDraft = draft;
    return this.similarResets >= 2;
  }

  get hasDraft(): boolean {
    return !!this.previous?.text.trim();
  }

  constructor(newId: (prefix: string) => string, publish: (reply: Reply) => void) {
    this.newId = newId;
    this.publish = publish;
  }

  append(text: string): void {
    if (!text) return;
    this.current += text;
    // A reconnect can replay the last answer in different-sized chunks.
    // Hold just the matching prefix. On divergence expose the whole new reply.
    if (!this.currentId && this.previous?.text.startsWith(this.current)) return;
    this.flush();
  }

  private flush(): void {
    this.currentId ??= this.newId("assistant");
    this.publish({ id: this.currentId, text: this.current });
  }

  /** A tool or user (including a goal notification) makes repeated text meaningful. */
  boundary(progress = false): void {
    if (this.current) {
      if (this.current === this.previous?.text) {
        this.replays++;
      } else {
        if (!this.currentId) this.flush(); // shorter revision, not a replay
        this.previous = { id: this.currentId!, text: this.current };
        // Some terminal results concatenate several already delivered model turns.
        this.recentText = (this.recentText + this.current).slice(-128_000);
      }
    }
    this.current = "";
    this.currentId = undefined;
    if (progress) {
      this.previous = undefined;
      this.lastResetDraft = undefined;
      this.similarResets = 0;
    }
  }

  /** `wait()` may supply the missing final text or complete a truncated stream. */
  finish(result?: string): void {
    this.boundary();
    if (!result?.trim() || this.previous?.text.trim() === result.trim()) return;
    if (this.previous && result.length > this.previous.text.length && this.recentText.endsWith(result)) return;
    const id = this.previous && result.startsWith(this.previous.text)
      ? this.previous.id : this.newId("assistant");
    this.publish({ id, text: result });
  }

  tool(event: Extract<CursorSDKMessage, { type: "tool_call" }>): string | undefined {
    const known = this.calls.get(event.call_id);
    // A terminal card must not be reopened (including its child session).
    if (known?.done) return undefined;
    if (!known) this.boundary(true);
    const id = known?.id ?? this.newId("tool");
    this.calls.set(event.call_id, { id, done: event.status !== "running" });
    return id;
  }

  get pendingTool(): boolean {
    for (const call of this.calls.values()) if (!call.done) return true;
    return false;
  }
}

/** Add distinct runs, not a run's individual usage events to its own total. */
export function addUsage(a?: CursorTokenUsage, b?: CursorTokenUsage): CursorTokenUsage | undefined {
  if (!a || !b) return a ?? b;
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    reasoningTokens: (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0),
  };
}
