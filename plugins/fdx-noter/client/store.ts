import { matchesDisplayedTitle } from "./preview-plan.ts";
import { resources } from "./i18n-resources.ts";
import type { QuoteContext } from "../shared/format";
import type { NoteLabel } from "../shared/labels";
import type { Anchor } from "./anchor";

/**
 * Annotations made in this app window, across every host the plugin runs on.
 * No DOM here, so it runs under `node --test`.
 *
 * The composer's attachments are the source of truth. The store adds what the
 * composer cannot hold: the number, and where the text sits in the reply.
 */

export interface Annotation {
  /** Also the attachment item's id. */
  id: string;
  /** The plugin instance (host) that owns the chip. */
  owner: string;
  agentId: string;
  number: number;
  /** The chat row the text came from. */
  messageId: string;
  /** The row's position in the chat list when it was made, a hint for scrolling back to it. */
  rowIndex: number | null;
  quote: string;
  code: { language: string | null } | null;
  /** Disambiguation context sent to the agent when the quote repeats or is short. */
  context?: QuoteContext | null;
  comment: string;
  anchor: Anchor;
  /** `range.toString()` when it was made: a cheap check that a live range still holds. */
  rangeText: string;
  /**
   * `selection.toString().trim()` when it was made: the plain-text preview the
   * comment card and the hover preview share, with line breaks between blocks.
   * Missing in older caches.
   */
  preview?: string;
  /** The chip title, matched against the cards of a sent message. Missing in older caches. */
  title?: string;
  /** A quick label such as thumbs up. */
  label?: NoteLabel | null;
  /** Paths of images pasted into the note, on the daemon's machine. */
  images?: string[];
  createdAt: number;
}

/** What an edit may change. Fields left out stay as they are. */
export interface NoteChange {
  comment: string;
  label?: NoteLabel | null;
  images?: string[];
}

export interface LiveChip {
  id: string;
}

type Listener = () => void;

export class AnnotationStore {
  private readonly items = new Map<string, Annotation>();
  /** Last number used per agent. Back to 0 when the agent has no chips left. */
  private readonly counters = new Map<string, number>();
  private readonly listeners = new Set<Listener>();

  list(): Annotation[] {
    return [...this.items.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  forAgent(agentId: string): Annotation[] {
    return this.list().filter((item) => item.agentId === agentId);
  }

  get(id: string): Annotation | undefined {
    return this.items.get(id);
  }

  get size(): number {
    return this.items.size;
  }

  agentIds(owner?: string): string[] {
    const ids = new Set<string>();
    for (const item of this.items.values()) if (!owner || item.owner === owner) ids.add(item.agentId);
    return [...ids];
  }

  /** The number the next chip of this agent gets. */
  nextNumber(agentId: string): number {
    return (this.counters.get(agentId) ?? 0) + 1;
  }

  add(annotation: Annotation): void {
    this.items.set(annotation.id, annotation);
    const counter = this.counters.get(annotation.agentId) ?? 0;
    this.counters.set(annotation.agentId, Math.max(counter, annotation.number));
    this.emit();
  }

  update(id: string, patch: NoteChange): Annotation | undefined {
    const existing = this.items.get(id);
    if (!existing) return undefined;
    const updated: Annotation = { ...existing, ...patch };
    this.items.set(id, updated);
    this.emit();
    return updated;
  }

  remove(id: string): Annotation | undefined {
    const item = this.items.get(id);
    if (!item) return undefined;
    this.items.delete(id);
    this.resetIfEmpty(item.agentId);
    this.emit();
    return item;
  }

  /**
   * Matches the store to one agent's chips. Annotations whose chip is gone are
   * removed; chips the store does not know are looked up with `restore`, which
   * covers a reload of the app. Returns the removed annotations.
   */
  reconcile(
    owner: string,
    agentId: string,
    chips: readonly LiveChip[],
    restore: (id: string) => Annotation | undefined,
  ): Annotation[] {
    const live = new Set(chips.map((chip) => chip.id));
    const removed: Annotation[] = [];
    let changed = false;
    for (const item of [...this.items.values()]) {
      if (item.owner !== owner || item.agentId !== agentId || live.has(item.id)) continue;
      this.items.delete(item.id);
      removed.push(item);
      changed = true;
    }
    for (const chip of chips) {
      if (this.items.has(chip.id)) continue;
      const cached = restore(chip.id);
      if (!cached || cached.agentId !== agentId) continue;
      const item = { ...cached, owner };
      this.items.set(item.id, item);
      const counter = this.counters.get(agentId) ?? 0;
      this.counters.set(agentId, Math.max(counter, item.number));
      changed = true;
    }
    if (chips.length === 0) this.counters.delete(agentId);
    else this.resetIfEmpty(agentId);
    if (changed) this.emit();
    return removed;
  }

  /** Drops everything an owner holds, when its plugin instance stops. */
  dropOwner(owner: string): void {
    let changed = false;
    for (const item of [...this.items.values()]) {
      if (item.owner !== owner) continue;
      this.items.delete(item.id);
      this.resetIfEmpty(item.agentId);
      changed = true;
    }
    if (changed) this.emit();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private resetIfEmpty(agentId: string): void {
    for (const item of this.items.values()) if (item.agentId === agentId) return;
    this.counters.delete(agentId);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

// ---------------------------------------------------------------------------
// Cache, so highlights come back after the app reloads with chips still in drafts.

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const CACHE_KEY = "fdx-noter:v1";
const MAX_ENTRIES = 200;
const TTL_MS = 7 * 24 * 60 * 60_000;

/**
 * Read once, then kept in memory; storage is written only when an entry
 * changes. Another window's later writes are not seen, which is fine: each
 * window restores the chips it shows.
 */
export class AnnotationCache {
  private readonly storage: KeyValueStorage | null;
  private readonly now: () => number;
  private entries: Record<string, Annotation> | null = null;

  constructor(storage: KeyValueStorage | null, now: () => number = Date.now) {
    this.storage = storage;
    this.now = now;
  }

  get(id: string): Annotation | undefined {
    const item = this.read()[id];
    return item && this.fresh(item) ? item : undefined;
  }

  agentIds(): string[] {
    return [...new Set(Object.values(this.read()).filter((item) => this.fresh(item)).map((item) => item.agentId))];
  }

  put(annotation: Annotation): void {
    const entries = this.read();
    entries[annotation.id] = annotation;
    this.write(entries);
  }

  delete(ids: readonly string[]): void {
    if (ids.length === 0) return;
    const entries = this.read();
    let changed = false;
    for (const id of ids) {
      if (id in entries) {
        delete entries[id];
        changed = true;
      }
    }
    if (changed) this.write(entries);
  }

  private fresh(item: Annotation): boolean {
    return item.createdAt >= this.now() - TTL_MS;
  }

  private read(): Record<string, Annotation> {
    if (this.entries) return this.entries;
    const entries: Record<string, Annotation> = {};
    try {
      const raw = this.storage?.getItem(CACHE_KEY) ?? null;
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      if (parsed && typeof parsed === "object") {
        for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
          if (isAnnotation(value) && value.id === id && this.fresh(value)) {
            entries[id] = { ...value, rowIndex: value.rowIndex ?? null, context: value.context ?? null };
          }
        }
      }
    } catch {
      // Unreadable storage: start empty.
    }
    this.entries = entries;
    return entries;
  }

  private write(entries: Record<string, Annotation>): void {
    const kept = Object.values(entries)
      .filter((item) => this.fresh(item))
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_ENTRIES);
    this.entries = Object.fromEntries(kept.map((item) => [item.id, item]));
    if (!this.storage) return;
    try {
      this.storage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(kept.map((item) => [item.id, item]))));
    } catch {
      // Storage full or unavailable: highlights just will not survive a reload.
    }
  }
}

export function isAnnotation(value: unknown): value is Annotation {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<Annotation>;
  const anchor = item.anchor as Partial<Annotation["anchor"]> | null | undefined;
  const code = item.code as unknown;
  return (
    typeof item.id === "string" &&
    typeof item.owner === "string" &&
    typeof item.agentId === "string" &&
    typeof item.messageId === "string" &&
    (item.rowIndex === undefined || item.rowIndex === null || Number.isInteger(item.rowIndex)) &&
    Number.isInteger(item.number) &&
    (item.number as number) > 0 &&
    typeof item.quote === "string" &&
    typeof item.comment === "string" &&
    typeof item.rangeText === "string" &&
    (item.preview === undefined || typeof item.preview === "string") &&
    (item.title === undefined || typeof item.title === "string") &&
    (item.label === undefined || item.label === null || isLabel(item.label)) &&
    (item.images === undefined || (Array.isArray(item.images) && item.images.every((image) => typeof image === "string"))) &&
    Number.isFinite(item.createdAt) &&
    (code === null || (typeof code === "object" && code !== null)) &&
    (item.context === undefined || item.context === null || isQuoteContext(item.context)) &&
    Boolean(anchor) &&
    typeof anchor!.anchorText === "string" &&
    anchor!.anchorText.length > 0 &&
    typeof anchor!.prefix === "string" &&
    typeof anchor!.suffix === "string" &&
    Number.isInteger(anchor!.startOffset)
  );
}

function isLabel(value: unknown): value is NoteLabel {
  if (!value || typeof value !== "object") return false;
  const label = value as Partial<NoteLabel>;
  return (
    typeof label.emoji === "string" &&
    typeof label.text === "string" &&
    (label.tip === undefined || typeof label.tip === "string")
  );
}

function isQuoteContext(value: unknown): value is QuoteContext {
  if (!value || typeof value !== "object") return false;
  const ctx = value as Partial<QuoteContext>;
  const match = ctx.match as { index?: unknown; total?: unknown } | null | undefined;
  return (
    (ctx.section === null || typeof ctx.section === "string") &&
    typeof ctx.before === "string" &&
    typeof ctx.after === "string" &&
    (match === null ||
      (typeof match === "object" &&
        match !== null &&
        Number.isInteger(match.index) &&
        (match.index as number) > 0 &&
        Number.isInteger(match.total) &&
        (match.total as number) >= (match.index as number)))
  );
}

// ---------------------------------------------------------------------------
// Sent history, so the quote cards of a sent message can show their passage.

/**
 * Annotations that left the composer, kept so the quote cards of a sent message
 * can still show their passage. No DOM here, so it runs under `node --test`.
 *
 * A sent message shows each chip as a card with only its title and "Annotation
 * N"; the chip's id is gone. Numbers restart in every turn, so a card is never
 * matched by its number alone. Instead, when a new user message appears, its
 * cards are matched once against the chips that left the composer moments
 * before, and the result is pinned to the message id. Chips removed with their
 * X never get a message, so they expire on their own.
 */

export interface SentCard {
  number: number;
  /** The card title as shown, the chip title when it was sent. */
  title: string;
}

interface SentEntry {
  annotation: Annotation;
  removedAt: number;
}

interface Binding {
  agentId: string;
  messageId: string;
  ids: string[];
  boundAt: number;
}

interface State {
  entries: Record<string, SentEntry>;
  bindings: Record<string, Binding>;
}

export const SENT_KEY = "fdx-noter:sent:v1";
/** How far apart a chip leaving the composer and its message appearing may be. */
export const BIND_WINDOW_MS = 5_000;
export const SOURCE_TITLES = [...new Set(Object.values(resources).map((resource) => resource.source.title))];

/** Chips that never matched a message (removed with X) are dropped after this. */
const UNBOUND_TTL_MS = 60_000;
// TTL_MS and MAX_ENTRIES: the same policy as the annotation cache above.

export class SentHistory {
  private readonly storage: KeyValueStorage | null;
  private readonly now: () => number;
  private readonly titleOf: (annotation: Annotation) => string;
  private state: State | null = null;

  constructor(
    storage: KeyValueStorage | null,
    titleOf: (annotation: Annotation) => string,
    now: () => number = Date.now,
  ) {
    this.storage = storage;
    this.titleOf = titleOf;
    this.now = now;
  }

  expire(): void {
    const state = this.read();
    const next = this.prune(state);
    if (Object.keys(next.entries).length !== Object.keys(state.entries).length) this.write(next);
  }

  /** Chips that just left the composer, by X or by sending. */
  record(annotations: readonly Annotation[]): void {
    if (annotations.length === 0) return;
    const state = this.read();
    const removedAt = this.now();
    for (const annotation of annotations) state.entries[annotation.id] = { annotation, removedAt };
    this.write(state);
  }

  /** Queue snapshots retain both IDs. Pin before dispatch, even if no card ever renders. */
  bindQueued(agentId: string, messageId: string, ids: readonly string[]): void {
    const state = this.read();
    const name = key(agentId, messageId);
    const matched = [...new Set(ids)].filter(id => state.entries[id]?.annotation?.agentId === agentId);
    if (!matched.length) return;
    const previous = state.bindings[name]?.ids;
    if (previous?.length === matched.length && matched.every((id, i) => previous[i] === id)) return;
    // Withdrawing and resubmitting a queued message can reuse its attachment IDs.
    for (const [other, binding] of Object.entries(state.bindings)) {
      if (other === name || binding.agentId !== agentId) continue;
      binding.ids = binding.ids.filter(id => !matched.includes(id));
      if (!binding.ids.length) delete state.bindings[other];
    }
    state.bindings[name] = { agentId, messageId, ids: matched, boundAt: this.now() };
    this.write(state);
  }

  /** Return withdrawn chips to the composer instead of reserving them for a canceled send. */
  reclaim(agentId: string, id: string): Annotation | undefined {
    const state = this.read();
    const item = state.entries[id]?.annotation;
    if (!item || item.agentId !== agentId) return;
    delete state.entries[id];
    this.write(state);
    return item;
  }

  isBound(agentId: string, messageId: string): boolean {
    return key(agentId, messageId) in this.read().bindings;
  }

  /**
   * Pins a sent message's cards to the chips that left the composer around
   * `seenAt`, when the message first appeared. In a mixed line skip unrelated numeric chips. Otherwise every card must match an entry
   * of the same agent with the same number and title that no other message
   * took; when several do, the one closest in time wins. Returns the bound
   * annotations, or null when the cards do not match (yet).
   */
  bind(agentId: string, messageId: string, cards: readonly SentCard[], seenAt: number, mixed = false): Annotation[] | null {
    const state = this.read();
    const existing = state.bindings[key(agentId, messageId)];
    if (existing) return this.resolve(state, existing);
    if (cards.length === 0) return null;
    const taken = new Set<string>();
    for (const binding of Object.values(state.bindings)) for (const id of binding.ids) taken.add(id);
    const picked: string[] = [];
    for (const card of cards) {
      const details = SOURCE_TITLES.map((source) => source + " " + card.number);
      let best: SentEntry | null = null;
      for (const entry of Object.values(state.entries)) {
        const item = entry.annotation;
        if (item.agentId !== agentId || item.number !== card.number) continue;
        if (taken.has(item.id) || picked.includes(item.id)) continue;
        if (Math.abs(entry.removedAt - seenAt) > BIND_WINDOW_MS) continue;
        if (!matchesDisplayedTitle(this.titleOf(item), card.title, details)) continue;
        if (!best || Math.abs(entry.removedAt - seenAt) < Math.abs(best.removedAt - seenAt)) best = entry;
      }
      if (!best && mixed) continue;
      if (!best) return null;
      picked.push(best.annotation.id);
    }
    if (!picked.length) return null;
    const binding: Binding = { agentId, messageId, ids: picked, boundAt: this.now() };
    state.bindings[key(agentId, messageId)] = binding;
    this.write(state);
    return this.resolve(state, binding);
  }

  /** The annotations pinned to a sent message, in card order. */
  lookup(agentId: string, messageId: string): Annotation[] {
    const state = this.read();
    const binding = state.bindings[key(agentId, messageId)];
    return binding ? this.resolve(state, binding) : [];
  }

  private resolve(state: State, binding: Binding): Annotation[] {
    return binding.ids.map((id) => state.entries[id]?.annotation).filter((item): item is Annotation => Boolean(item));
  }

  private read(): State {
    if (this.state) return this.state;
    const state: State = { entries: {}, bindings: {} };
    try {
      const raw = this.storage?.getItem(SENT_KEY) ?? null;
      const parsed = raw ? (JSON.parse(raw) as Partial<State>) : null;
      for (const [id, value] of Object.entries(parsed?.entries ?? {})) {
        const entry = value as Partial<SentEntry> | null;
        if (entry && isAnnotation(entry.annotation) && entry.annotation.id === id && Number.isFinite(entry.removedAt)) {
          state.entries[id] = { annotation: entry.annotation, removedAt: entry.removedAt as number };
        }
      }
      for (const [name, value] of Object.entries(parsed?.bindings ?? {})) {
        const binding = value as Partial<Binding> | null;
        if (
          binding &&
          typeof binding.agentId === "string" &&
          typeof binding.messageId === "string" &&
          Array.isArray(binding.ids) &&
          binding.ids.every((id) => typeof id === "string") &&
          Number.isFinite(binding.boundAt) &&
          name === key(binding.agentId, binding.messageId)
        ) {
          state.bindings[name] = binding as Binding;
        }
      }
    } catch {
      // Unreadable storage: start empty.
    }
    this.state = this.prune(state);
    if (Object.keys(state.entries).length !== Object.keys(this.state.entries).length) this.write(this.state);
    return this.state;
  }

  /** Drops expired entries, keeps the newest within the cap, and bindings whose entries are gone. */
  private prune(state: State): State {
    const now = this.now();
    const bound = new Set<string>();
    for (const binding of Object.values(state.bindings)) for (const id of binding.ids) bound.add(id);
    const kept = Object.values(state.entries)
      .filter((entry) => entry.removedAt >= now - TTL_MS)
      .filter((entry) => bound.has(entry.annotation.id) || entry.removedAt > now - UNBOUND_TTL_MS)
      .sort((a, b) => b.removedAt - a.removedAt)
      .slice(0, MAX_ENTRIES);
    const entries = Object.fromEntries(kept.map((entry) => [entry.annotation.id, entry]));
    const bindings: Record<string, Binding> = {};
    for (const [name, binding] of Object.entries(state.bindings)) {
      const ids = binding.ids.filter((id) => id in entries);
      if (ids.length > 0) bindings[name] = { ...binding, ids };
    }
    return { entries, bindings };
  }

  private write(state: State): void {
    this.state = this.prune(state);
    if (!this.storage) return;
    try {
      this.storage.setItem(SENT_KEY, JSON.stringify(this.state));
    } catch {
      // Storage full or unavailable: sent cards just lose their preview after a reload.
    }
  }
}

function key(agentId: string, messageId: string): string {
  return `${agentId}\n${messageId}`;
}
