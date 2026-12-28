import type { PluginAttachmentItem } from "@getpaseo/plugin";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { copyText } from "@getpaseo/plugin/client/ui";
import { CHIP_URL, reportFocusRpc, saveImageRpc, transcribeRpc } from "../shared/contracts";
import { DEFAULT_PREFS, prefsWatch, type NoterPrefs } from "../shared/settings";
import { chipTitle, formatForAgent } from "../shared/format";
import { installHighlights, type HighlightLayer } from "./dom/highlights";
import {
  agentIdFor,
  attachmentLabelOf,
  CHAT_SCROLL,
  composerAt,
  composerInputs,
  editorText,
  focusedAgentId,
  isPluginChipRemove,
  isWeb,
  pluginChipOf,
  pluginChipOpenLabel,
  scrollForAgent,
  sentAttachmentCards,
  sentCardOf,
  sentMessageRows,
  summaryKindsCss,
  sentNotesCss,
  visibleAgentIds,
} from "./dom/host";
import { installJump } from "./dom/jump";
import { installPreview, type PreviewLayer, type PreviewTarget } from "./dom/preview";
import { installRows, type RowsLayer } from "./dom/rows";
import { installSelection, type Capture, type DeleteOrigin, type SelectionLayer, type TextKey } from "./dom/selection";
import { installToast, type ToastLayer } from "./dom/toast";
import { planRestore, planRewrite, withChipUrl, type RewritePlan } from "./edit-plan";
import { rewriteDraft } from "./popover-plan";
import { messages } from "./i18n";
import { identifierNumber, matchesDisplayedTitle, previewFromAgentText, previewFromAnnotation } from "./preview-plan";
import { chipSource, isOwnChip, type OwnAttachment } from "./jump-plan";
import type { NoteDraft } from "./note-plan";
import { isNotesText, notesText } from "./send-text";
import { SOURCE_ID } from "./source";
import {
  AnnotationCache,
  AnnotationStore,
  BIND_WINDOW_MS,
  SentHistory,
  SOURCE_TITLES,
  type Annotation,
  type KeyValueStorage,
  type NoteChange,
  type SentCard,
} from "./store";

/*
 * Ties the DOM layers to the composer.
 *
 * Paseo runs one client instance of this plugin per connected host that has
 * it installed, all in the same window. The selection bar, the highlights and
 * the store are shared through `globalThis`, so there is one bar and one set
 * of badges; each instance answers for the chats of its own host.
 */

declare const window: any;
declare const document: any;
declare const localStorage: KeyValueStorage | undefined;

const SYNC_EVERY_MS = 1000;
const GLOBAL_KEY = "__fdxNoterShared_v1";
/** For plugins that send past the composer, such as FDX Grill; see `Instance.take`. */
const BRIDGE_KEY = "__fdxNoterBridge_v1";
/** Rows seen this long ago are forgotten; they are long past binding. */
const SEEN_TTL_MS = 10 * 60_000;
type AttachmentItem = PluginAttachmentItem;

/** A chip deleted from the edit card, kept for Undo. */
interface DeletedChip {
  annotation: Annotation;
  item: AttachmentItem;
  /** This plugin's chip order right before the delete. */
  before: string[];
}

type Params = Record<string, string | number>;
type Payload = { data: string; mimeType: string };

interface Instance {
  token: string;
  owns(agentId: string): boolean;
  add(capture: Capture, draft: NoteDraft): string | null;
  edit(id: string, change: NoteChange, draftAgentId?: string): string | null;
  /** Removes the chip and the annotation. Resolves to what Undo needs, or an error message. */
  remove(id: string): DeletedChip | string;
  /** Puts a deleted chip back, with `comment` when given. Resolves to an error message, or null. */
  restore(deleted: DeletedChip, comment: string | null): string | null;
  /** The text of the one picker chip with this title, or null when none or several have it. */
  pickerText(agentId: string, title: string): string | null;
  /**
   * This plugin's chips in the agent's composer, or null when this host has no
   * composer for it. Missing on an instance registered by an older bundle.
   */
  ownAttachments?(agentId: string): OwnAttachment[] | null;
  t(key: TextKey, params?: Params): string;
  deletedText(number: number): string;
  storeChanged?(): void;
  /** This host's saved preferences. Missing on an instance registered by an older bundle. */
  prefs?(): NoterPrefs;
  transcribe?(audio: Payload): Promise<{ text: string } | { error: string }>;
  saveImage?(image: Payload): Promise<{ path: string } | { error: string }>;
  focusComposer?(agentId: string): void;
  /** Hands the pending notes to another sender and pins them to its message. */
  take?(agentId: string, messageId: string): TakenNotes | null;
}

interface TakenNotes {
  /** As Paseo itself builds them from the composer's chips. */
  attachments: object[];
  restore(): void;
}

interface Shared {
  store: AnnotationStore;
  unsubscribeStore?: () => void;
  updateSummary?: (rows?: SentRows) => void;
  summaryStyle?: any | null;
  cache: AnnotationCache;
  /** Missing on an object made by an older bundle; `startUi` fills it in. */
  sent?: SentHistory;
  /** When each sent message row was first seen, by agent and row id. */
  seen?: Map<string, number>;
  instances: Map<string, Instance>;
  nextToken: number;
  highlights: HighlightLayer | null;
  selection: SelectionLayer | null;
  jump: ReturnType<typeof installJump> | null;
  preview?: PreviewLayer | null;
  toast?: ToastLayer | null;
  rows?: RowsLayer | null;
}

function storage(): KeyValueStorage | null {
  try {
    return !isWeb() || typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function shared(): Shared {
  const scope = globalThis as unknown as Record<string, Shared | undefined>;
  let value = scope[GLOBAL_KEY];
  if (!value) {
    value = {
      store: new AnnotationStore(),
      cache: new AnnotationCache(storage()),
      instances: new Map(),
      nextToken: 0,
      highlights: null,
      selection: null,
      jump: null,
    };
    scope[GLOBAL_KEY] = value;
  }
  return value;
}

function ownerOf(state: Shared, agentId: string): Instance | null {
  for (const instance of state.instances.values()) if (instance.owns(agentId)) return instance;
  return null;
}

function anyInstance(state: Shared): Instance | null {
  return state.instances.values().next().value ?? null;
}

/** The preferences of the host that owns the agent's chat, else of any host. */
function prefsFor(state: Shared, agentId: string | null): NoterPrefs {
  const owner = agentId ? ownerOf(state, agentId) : null;
  return owner?.prefs?.() ?? anyInstance(state)?.prefs?.() ?? DEFAULT_PREFS;
}

const notAvailable = (state: Shared) => anyInstance(state)?.t("errors.noComposer") ?? "";

const acceptsSentType = (subtitle: string) => identifierNumber(subtitle) !== null;
const titleOf = (annotation: Annotation) => annotation.title ?? chipTitle(annotation.rangeText);

/** The sent card under `node` and the annotation pinned to it, if any. */
function sentAnnotationAt(state: Shared, node: any): { annotation: Annotation; card: any; label: string } | null {
  const found = sentCardOf(node, acceptsSentType);
  if (!found || !state.sent) return null;
  const agentId = agentIdFor(found.row);
  const number = identifierNumber(found.card.subtitle);
  if (!agentId || number === null) return null;
  const details = SOURCE_TITLES.map((title) => title + " " + number);
  const annotation = state.sent.lookup(agentId, found.messageId).find((item) =>
    item.number === number && matchesDisplayedTitle(titleOf(item), found.card.title, details));

  if (!annotation) return null;
  const source = anyInstance(state)?.t("source.title") ?? SOURCE_TITLES[0] ?? "";
  return { annotation, card: found.card.card, label: (source + " " + number).trim() };
}

/** What the hover preview shows for the chip or sent card under `node`. */
function previewAt(state: Shared, node: any): PreviewTarget | null {
  const chip = pluginChipOf(node);
  if (!chip) {
    const sent = sentAnnotationAt(state, node);
    return sent ? { anchor: sent.card, data: previewFromAnnotation(sent.annotation, sent.label) } : null;
  }
  const textLabel = attachmentLabelOf(chip);
  const agentId = agentIdFor(chip);
  if (!textLabel || !agentId || isPluginChipRemove(node)) return null;
  const label = { ...textLabel, openLabel: pluginChipOpenLabel(chip) };
  const owner = ownerOf(state, agentId);
  const parsed = chipSource(label, SOURCE_TITLES);
  if (!parsed || !isOwnChip(label, SOURCE_TITLES, owner?.ownAttachments?.(agentId) ?? null)) return null;
  const detail = parsed.title + " " + parsed.identifier;
  const number = identifierNumber(parsed.identifier);
  if (number !== null) {
    const annotation = state.store.forAgent(agentId).find((item) => item.number === number);
    return annotation ? { anchor: chip, data: previewFromAnnotation(annotation, detail) } : null;
  }
  const text = owner?.pickerText(agentId, label.title) ?? null;
  const data = text ? previewFromAgentText(text, detail) : null;
  return data ? { anchor: chip, data } : null;
}

/** Resolve pane ownership once per sync for both binding and summary styling. */
function visibleSentRows() {
  return sentMessageRows().map(entry => ({ ...entry, agentId: agentIdFor(entry.row) }));
}
type SentRows = ReturnType<typeof visibleSentRows>;

function updateSummary(state: Shared, rows: SentRows = visibleSentRows()): void {
  const agents = visibleAgentIds().filter(id => ownerOf(state, id)?.ownAttachments?.(id)?.length);
  const messages = new Set<string>();
  const missing: string[] = [];
  for (const { agentId, messageId, row } of rows) {
    if (!agentId || !state.sent?.isBound(agentId, messageId)) continue;
    messages.add(messageId);
    // Some providers echo only the prompt text, without attachment cards.
    if (!sentAttachmentCards(row, acceptsSentType, { includeHidden: true }).length) {
      const notes = state.sent.lookup(agentId, messageId).map(item =>
        [`#${item.number}`, item.label?.emoji, `“${chipTitle(item.rangeText, 100)}”`].filter(Boolean).join(" ") +
          (item.comment ? `\n${chipTitle(item.comment, 300)}` : ""));
      if (notes.length) missing.push(sentNotesCss(messageId, notes));
    }
  }
  // visibleAgentIds already returns unique IDs. Stable ordering avoids unnecessary style invalidations.
  const css = [summaryKindsCss(agents.sort(), [...messages].sort()), ...missing].join("\n");
  if (!css) {
    state.summaryStyle?.remove();
    state.summaryStyle = null;
  } else if (!state.summaryStyle) {
    const style = document.createElement("style");
    style.setAttribute("data-fdx-noter-summary", "");
    style.textContent = css;
    document.head.appendChild(style);
    state.summaryStyle = style;
  } else if (state.summaryStyle.textContent !== css) {
    state.summaryStyle.textContent = css;
  }
}

/**
 * Pins the quote cards of a just-sent message to the chips that left the
 * composer. Only the newest user message of a chat is a candidate, and only
 * shortly after it first appeared; see `SentHistory.bind`.
 */
function bindSentMessages(state: Shared, rows: SentRows): void {
  const sent = state.sent;
  const seen = state.seen;
  if (!sent || !seen) return;
  const now = Date.now();
  // The newest user message of each chat: the highest list position, or the
  // last in document order when the list does not number its rows.
  const newest = new Map<any, { row: any; index: number | null }>();
  for (const { row, index } of rows) {
    const scroller = row.closest(CHAT_SCROLL);
    if (!scroller) continue;
    const best = newest.get(scroller);
    if (!best || index === null || best.index === null || index >= best.index) newest.set(scroller, { row, index });
  }
  for (const { row, messageId, agentId } of rows) {
    if (!agentId) continue;
    const seenKey = `${agentId}\n${messageId}`;
    let seenAt = seen.get(seenKey);
    if (seenAt === undefined) {
      seenAt = now;
      seen.set(seenKey, now);
    }
    if (now - seenAt > BIND_WINDOW_MS * 2 || sent.isBound(agentId, messageId)) continue;
    const scroller = row.closest(CHAT_SCROLL);
    if (scroller && newest.get(scroller)?.row !== row) continue;
    const cards: SentCard[] = [];
    for (const card of sentAttachmentCards(row, acceptsSentType, { includeHidden: true })) {
      const number = identifierNumber(card.subtitle);
      if (number !== null) cards.push({ number, title: card.title });
    }
    if (cards.length > 0) sent.bind(agentId, messageId, cards, seenAt, true);
  }
  for (const [seenKey, at] of seen) if (now - at > SEEN_TTL_MS) seen.delete(seenKey);
}

/**
 * Builds the shared UI with this bundle's code. Called by every instance that
 * starts: on a reload or upgrade the new bundle starts before the old one stops,
 * so the newest code takes over the UI and the store, keeping the annotations.
 */
function startUi(state: Shared): void {
  stopUi(state);
  const store = new AnnotationStore();
  for (const item of state.store.list()) store.add(item);
  state.store = store;
  // The UI owns the current store. Each host keeps its subscribers across replacements.
  const notify = () => {
    for (const instance of state.instances.values()) instance.storeChanged?.();
  };
  state.unsubscribeStore = store.subscribe(notify);
  notify();
  state.cache = new AnnotationCache(storage());
  state.sent = new SentHistory(storage(), titleOf);
  state.seen ??= new Map();
  let selection: SelectionLayer | null = null;
  const toast = installToast();
  const t = (key: TextKey, params?: Params) => anyInstance(state)?.t(key, params) ?? key;
  const highlights = installHighlights(store, "0", {
    onBadgeClick(id) {
      const item = store.get(id);
      if (item) selection?.openEdit(item);
    },
    badgeLabel: (id) => {
      const label = store.get(id)?.label;
      const edit = t("badge.edit");
      return label ? `${label.emoji} ${label.text}. ${edit}` : edit;
    },
  });
  const ownerOfNote = (item: Annotation) => state.instances.get(item.owner) ?? ownerOf(state, item.agentId);
  /** Deletes a note and offers Undo where it was. */
  const removeNote = (id: string, draft: string | null, from: DeleteOrigin): string | null => {
    const item = store.get(id);
    if (!item) return t("errors.annotationGone");
    const owner = ownerOfNote(item);
    if (!owner) return notAvailable(state);
    const deleted = owner.remove(id);
    if (typeof deleted === "string") return deleted;
    toast.show({
      text: owner.deletedText(deleted.annotation.number),
      actionLabel: owner.t("toast.undo"),
      onAction() {
        const restorer = state.instances.get(owner.token) ?? ownerOf(state, deleted.annotation.agentId);
        restorer?.restore(deleted, draft);
      },
      around: from.around,
      paletteFrom: from.paletteFrom,
    });
    return null;
  };
  selection = installSelection({
    t,
    prefs: (agentId) => prefsFor(state, agentId),
    canAnnotate: (agentId) => ownerOf(state, agentId) !== null,
    add(capture, draft) {
      const owner = ownerOf(state, capture.agentId);
      return owner ? owner.add(capture, draft) : notAvailable(state);
    },
    edit(id, change) {
      const item = store.get(id);
      if (!item) return t("errors.annotationGone");
      const owner = ownerOfNote(item);
      return owner ? owner.edit(id, change) : notAvailable(state);
    },
    remove: removeNote,
    async transcribe(agentId, audio) {
      const owner = ownerOf(state, agentId);
      if (!owner?.transcribe) return { error: notAvailable(state) };
      return owner.transcribe(audio);
    },
    async saveImage(agentId, image) {
      const owner = ownerOf(state, agentId);
      if (!owner?.saveImage) return { error: notAvailable(state) };
      return owner.saveImage(image);
    },
    focusComposer: (agentId) => ownerOf(state, agentId)?.focusComposer?.(agentId),
    copy: copyText,
    setDraft: (range) => highlights.setDraft(range),
    setActive: (id) => highlights.setActive(id),
    rangeFor: (annotation) => highlights.rangeFor(annotation),
    annotation: (id) => store.get(id),
    isBadgeEvent: (event) => event.target === highlights.element,
    subscribeStore: (listener) => store.subscribe(listener),
  });
  highlights.ignore(selection.element);
  const rows = installRows({
    t,
    notes(agentId) {
      const owner = ownerOf(state, agentId);
      if (!owner || !prefsFor(state, agentId).composerRows) return null;
      return store.forAgent(agentId).filter((item) => item.owner === owner.token);
    },
    canJump: (agentId) => Boolean(scrollForAgent(agentId)),
    jump: (item) => state.jump?.show(item),
    edit: (item, around) => selection?.openEdit(item, around),
    remove(item, around) {
      const rect = around.rect;
      // A note already gone from the composer leaves with the next sync.
      removeNote(item.id, null, {
        around: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        paletteFrom: around.paletteFrom,
      });
    },
  });
  const unsubscribeRows = store.subscribe(() => rows.refresh());
  state.rows = rows;
  const preview = installPreview({
    resolve: (node) => previewAt(state, node),
    isRemoveButton: isPluginChipRemove,
    blocked: () => selection?.isOpen() ?? false,
  });
  highlights.ignore(preview.element);
  highlights.ignore(toast.element);
  state.highlights = highlights;
  state.selection = selection;
  state.preview = preview;
  state.toast = toast;
  state.jump = installJump({
    sourceTitles: SOURCE_TITLES,
    ownAttachments: (agentId) => {
      // During a reload an older bundle's instance of the same host may come first; skip it.
      for (const instance of state.instances.values()) {
        const items = instance.ownAttachments?.(agentId);
        if (items) return items;
      }
      return null;
    },
    find: (agentId, number) => state.store.forAgent(agentId).find((item) => item.number === number),
    findSent: (node) => sentAnnotationAt(state, node),
    highlights,
  });
  state.updateSummary = rows => updateSummary(state, rows);
  state.updateSummary();
  const previous = state.unsubscribeStore;
  state.unsubscribeStore = () => {
    previous?.();
    unsubscribeRows();
  };
  rows.refresh();
  (globalThis as unknown as Record<string, unknown>)[BRIDGE_KEY] = {
    take: (agentId: string, messageId: string) => ownerOf(state, agentId)?.take?.(agentId, messageId) ?? null,
  };
}

function stopUi(state: Shared): void {
  delete (globalThis as unknown as Record<string, unknown>)[BRIDGE_KEY];
  state.updateSummary = undefined;
  state.summaryStyle?.remove();
  state.summaryStyle = null;
  state.unsubscribeStore?.();
  state.unsubscribeStore = undefined;
  state.jump?.();
  state.jump = null;
  state.preview?.dispose();
  state.rows?.dispose();
  state.rows = null;
  state.toast?.dispose();
  state.selection?.dispose();
  state.highlights?.dispose();
  state.preview = null;
  state.toast = null;
  state.selection = null;
  state.highlights = null;
}

/** Per-host composer bridge. Only web instances install DOM listeners and polling. */
export function installAnnotations(client: PluginClientContext) {
  const web = isWeb();
  const state = shared();
  const token = `h${state.nextToken++}`;

  const composerOf = (agentId: string) => client.composers({ agentId })[0] ?? null;

  const storeListeners = new Set<() => void>();
  let version = 0;
  let prefs: NoterPrefs = DEFAULT_PREFS;
  const prefsListeners = new Set<() => void>();

  function restoreItem(agentId: string, before: string[], item: AttachmentItem): string | null {
    const composer = composerOf(agentId);
    if (!composer) return client.i18n.t(messages, "errors.noComposer");
    const ownItems = composer.attachments.filter(chip => chip.sourceId === SOURCE_ID).map(chip => chip.item);
    const restorePlan = planRestore(ownItems, before, item);
    if (!restorePlan) return null;
    const error = applyPlan(composer, restorePlan);
    // Both anchored restore() and picker/draft Undo come through here.
    state.updateSummary?.();
    return error;
  }

  function applyPlan(composer: NonNullable<ReturnType<typeof composerOf>>, changes: RewritePlan<AttachmentItem>) {
    const plan = withChipUrl(changes, CHIP_URL);
    let firstError: string | null = null;
    for (const itemId of plan.removeIds) {
      try {
        composer.removeAttachment({ sourceId: SOURCE_ID, itemId });
      } catch (cause) {
        firstError ??= cause instanceof Error ? cause.message : String(cause);
      }
    }
    for (const restored of plan.addItems) {
      try {
        composer.addAttachment({ sourceId: SOURCE_ID, item: restored });
      } catch (cause) {
        firstError ??= cause instanceof Error ? cause.message : String(cause);
      }
    }
    return firstError;
  }

  const instance: Instance = {
    token,
    storeChanged() {
      version++;
      storeListeners.forEach(listener => listener());
    },
    owns: (agentId) => composerOf(agentId) !== null,
    t: (key, params) => client.i18n.t(messages, key as never, params as never),
    prefs: () => prefs,
    async transcribe(audio) {
      try {
        const result = await client.rpc(transcribeRpc, { audio: audio.data, mimeType: audio.mimeType });
        return result.status === "ok" ? { text: result.text } : { error: result.reason };
      } catch (cause) {
        return { error: cause instanceof Error ? cause.message : String(cause) };
      }
    },
    async saveImage(image) {
      try {
        return await client.rpc(saveImageRpc, { data: image.data, mimeType: image.mimeType });
      } catch (cause) {
        return { error: cause instanceof Error ? cause.message : String(cause) };
      }
    },
    focusComposer(agentId) {
      void composerOf(agentId)?.focus().catch(() => {});
    },
    deletedText: (number) => client.i18n.t(messages, "toast.deleted", { number }),
    add(capture, draft) {
      const composer = composerOf(capture.agentId);
      if (!composer) return client.i18n.t(messages, "errors.noComposer");
      const annotation: Annotation = {
        id: newId(),
        owner: token,
        agentId: capture.agentId,
        number: state.store.nextNumber(capture.agentId),
        messageId: capture.messageId,
        rowIndex: capture.rowIndex,
        quote: capture.quote,
        code: capture.code,
        context: capture.context,
        comment: draft.comment.trim(),
        anchor: capture.anchor,
        rangeText: capture.rangeText,
        preview: capture.preview,
        title: chipTitle(capture.preview),
        label: draft.label,
        images: [...draft.images],
        createdAt: Date.now(),
      };
      try {
        composer.addAttachment({
          sourceId: SOURCE_ID,
          item: {
            id: annotation.id,
            identifier: String(annotation.number),
            title: annotation.title!,
            url: CHIP_URL,
            text: formatForAgent(annotation),
            resourceType: "annotation",
          },
        });
      } catch (cause) {
        return cause instanceof Error ? cause.message : String(cause);
      }
      state.store.add(annotation);
      state.cache.put(annotation);
      state.updateSummary?.();
      return null;
    },
    edit(id, change, draftAgentId) {
      const existing = state.store.get(id);
      const agentId = existing?.agentId ?? draftAgentId;
      if (!agentId || (draftAgentId && draftAgentId !== agentId)) return client.i18n.t(messages, "errors.annotationGone");
      const composer = composerOf(agentId);
      if (!composer) return client.i18n.t(messages, "errors.noComposer");
      const ownItems = composer.attachments
        .filter((chip) => chip.sourceId === SOURCE_ID)
        .map((chip) => chip.item);
      const item = ownItems.find(candidate => candidate.id === id);
      if (!item || !identifierNumber(item.identifier)) return client.i18n.t(messages, "errors.annotationGone");
      const next = existing ? formatForAgent({ ...existing, ...change }) : rewriteDraft(item.text, change.comment);
      const rewrite = planRewrite(ownItems, id, next);
      if (!rewrite) return client.i18n.t(messages, "errors.annotationGone");
      const firstError = applyPlan(composer, rewrite);
      if (firstError) return firstError;
      const stored = state.store.update(id, change);
      if (stored) state.cache.put(stored);
      return null;
    },
    remove(id) {
      const existing = state.store.get(id);
      if (!existing) return client.i18n.t(messages, "errors.annotationGone");
      const composer = composerOf(existing.agentId);
      if (!composer) return client.i18n.t(messages, "errors.noComposer");
      const ownItems = composer.attachments
        .filter((chip) => chip.sourceId === SOURCE_ID)
        .map((chip) => chip.item);
      const item = ownItems.find((candidate) => candidate.id === id);
      if (!item) return client.i18n.t(messages, "errors.annotationGone");
      try {
        composer.removeAttachment({ sourceId: SOURCE_ID, itemId: id });
      } catch (cause) {
        return cause instanceof Error ? cause.message : String(cause);
      }
      // The numbers of the chips left stay as they are (ADR-002).
      state.store.remove(id);
      state.cache.delete([id]);
      state.updateSummary?.();
      return { annotation: existing, item: { ...item }, before: ownItems.map((candidate) => candidate.id) };
    },
    restore(deleted, comment) {
      if (state.store.get(deleted.annotation.id)) return null;
      const agentId = deleted.annotation.agentId;
      let annotation: Annotation = { ...deleted.annotation, owner: token, comment: comment ?? deleted.annotation.comment };
      // Every chip was cleared and new ones took the number in the meantime: take the next one.
      if (state.store.forAgent(agentId).some((item) => item.number === annotation.number)) {
        annotation = { ...annotation, number: state.store.nextNumber(agentId) };
      }
      const restored: AttachmentItem = {
        ...deleted.item,
        identifier: String(annotation.number),
        text: formatForAgent(annotation),
      };
      const firstError = restoreItem(agentId, deleted.before, restored);
      // `attachments` is a snapshot taken when the composer was looked up: look it up again.
      const after = composerOf(agentId);
      if (!after?.attachments.some((chip) => chip.sourceId === SOURCE_ID && chip.item.id === annotation.id)) {
        return firstError ?? client.i18n.t(messages, "errors.noComposer");
      }
      state.store.add(annotation);
      state.cache.put(annotation);
      return firstError;
    },
    pickerText(agentId, title) {
      const composer = composerOf(agentId);
      if (!composer) return null;
      const matches = composer.attachments.filter(
        (chip) => chip.sourceId === SOURCE_ID && !state.store.get(chip.item.id) && chip.item.identifier === "¶" &&
          matchesDisplayedTitle(chip.item.title, title, SOURCE_TITLES.map((source) => source + " ¶")),
      );
      return matches.length === 1 ? (matches[0]!.item.text ?? null) : null;
    },
    ownAttachments(agentId) {
      const composer = composerOf(agentId);
      if (!composer) return null;
      return composer.attachments
        .filter((chip) => chip.sourceId === SOURCE_ID)
        .map((chip) => ({ identifier: chip.item.identifier, title: chip.item.title }));
    },
    take(agentId, messageId) {
      const composer = composerOf(agentId);
      const items = composer?.attachments.filter((chip) => chip.sourceId === SOURCE_ID).map((chip) => chip.item) ?? [];
      if (!composer || !items.length) return null;
      const ids = items.map((item) => item.id);
      // Recorded before the chips go, so the message id is pinned without waiting for its row.
      state.sent?.record(ids.flatMap((id) => state.store.get(id) ?? []));
      state.sent?.bindQueued(agentId, messageId, ids);
      for (const itemId of ids) composer.removeAttachment({ sourceId: SOURCE_ID, itemId });
      sync(agentId);
      return {
        attachments: items.map((item) => ({
          type: "text",
          mimeType: "text/plain",
          title: `${item.identifier} ${item.title}`,
          text: item.text,
          externalResource: {
            provider: "fdx-noter",
            providerLabel: client.i18n.t(messages, "source.title"),
            resourceType: item.resourceType,
            id: item.id,
            identifier: item.identifier,
            title: item.title,
            url: item.url,
          },
        })),
        restore() {
          const target = composerOf(agentId);
          for (const item of items) target?.addAttachment({ sourceId: SOURCE_ID, item });
          sync(agentId);
        },
      };
    },
  };

  // Observe queue acceptance, not dispatch. A ready snapshot can arrive before or
  // after the composer clears. Once pinned, no subscription is needed during the wait.
  const queueWatches = new Map<string, () => void>();
  const watchQueue = (agentId: string) => {
    queueWatches.get(agentId)?.();
    try {
      const unsubscribe = client.paseo.agents.ref(agentId).queue.subscribe(({ items }) => {
        for (const item of items) {
          const ids = (item.attachments ?? []).flatMap(attachment => {
            const resource = attachment.type === "text" ? attachment.externalResource : null;
            return resource?.provider === "fdx-noter" ? [resource.id] : [];
          });
          if (ids.length) state.sent?.bindQueued(agentId, item.id, ids);
        }
      }, { onError: () => { /* Direct sends still use card matching. */ } });
      const timer = window.setTimeout(() => queueWatches.get(agentId)?.(), 60_000);
      queueWatches.set(agentId, () => {
        window.clearTimeout(timer);
        queueWatches.delete(agentId);
        unsubscribe();
      });
    } catch { /* Hosts without queue support still use card matching. */ }
  };

  /** Matches the store to this host's composers. Composers are local state, so this is cheap. */
  const sync = (only?: string) => {
    if (!web) return;
    const agentIds = only ? [only] : new Set([...state.store.agentIds(token), ...state.cache.agentIds(), ...visibleAgentIds()]);
    for (const agentId of agentIds) {
      const composer = composerOf(agentId);
      // Unknown here: another host's chat, or one still loading. Leave it alone.
      if (!composer) continue;
      const chips = composer.attachments.filter((chip) => chip.sourceId === SOURCE_ID).map((chip) => ({ id: chip.item.id }));
      const removed = state.store.reconcile(token, agentId, chips, (id) => {
        const cached = state.cache.get(id);
        if (cached) return cached;
        const restored = state.sent?.reclaim(agentId, id);
        if (restored) state.cache.put(restored);
        return restored;
      });
      state.cache.delete(removed.map((item) => item.id));
      // Sent or removed with X: kept briefly so a sent message's cards can find theirs.
      state.sent?.record(removed);
      if (removed.length) watchQueue(agentId);
    }
    clearNotesText();
    if (!only) state.sent?.expire();
    const rows = visibleSentRows();
    bindSentMessages(state, rows);
    state.updateSummary?.(rows);
    state.rows?.refresh();
    reportFocus();
  };

  // The attachment picker ranks the chat on screen first. Only this host's chats count.
  let focused: string | null = null;
  let reportedAt = 0;
  const reportFocus = () => {
    const focusedId = focusedAgentId();
    const candidates = focusedId ? [focusedId, ...visibleAgentIds()] : visibleAgentIds();
    const agentId = candidates.find((id) => composerOf(id) !== null) ?? null;
    if (agentId === focused && (!agentId || Date.now() - reportedAt < 240_000)) return;
    reportedAt = Date.now();
    focused = agentId;
    void client.rpc(reportFocusRpc, { agentId }).catch(() => {
      focused = null;
    });
  };

  // X on a chip and sending both clear chips on a click or Enter; check right after.
  let soon = 0;
  let later = 0;
  const syncSoon = () => {
    window.clearTimeout(soon);
    window.clearTimeout(later);
    soon = window.setTimeout(sync, 0);
    later = window.setTimeout(sync, 150);
  };
  const onPointerUp = () => syncSoon();
  const notesPhrase = (count: number) =>
    count === 1 ? client.i18n.t(messages, "noter.send.one") : client.i18n.t(messages, "noter.send.many", { count });
  const notesIn = (composer: NonNullable<ReturnType<typeof composerOf>>) =>
    composer.attachments.filter((chip) => chip.sourceId === SOURCE_ID).length;
  /**
   * Runs before Paseo reads the text to send. If nothing is sent after all, the
   * next `sync` clears the line again. See CIR-016.
   */
  const fillEmptyPrompt = (at: ReturnType<typeof composerAt>) => {
    const composer = at && composerOf(at.agentId);
    const text = composer ? notesText(at.text, notesIn(composer), notesPhrase) : null;
    if (!composer || text === null) return;
    try { composer.setPrompt(text); } catch { /* Locked composer: nothing is being sent. */ }
  };
  const clearNotesText = () => {
    for (const { agentId, editor } of composerInputs()) {
      if (!editor || !isNotesText(editorText(editor), notesPhrase)) continue;
      const composer = composerOf(agentId);
      if (!composer || !notesIn(composer)) continue;
      try { composer.setPrompt(""); } catch { /* Locked composer: try on the next sync. */ }
    }
  };
  const onKeyDown = (event: any) => {
    if (event.key !== "Enter") return;
    // Shift and Alt add a line; input methods confirm a word with Enter.
    if (!event.shiftKey && !event.altKey && !event.isComposing && event.keyCode !== 229) {
      const at = composerAt(event.target);
      if (at?.inEditor || at?.inSend) fillEmptyPrompt(at);
    }
    syncSoon();
  };
  const onClick = (event: any) => {
    const at = composerAt(event.target);
    if (at?.inSend) fillEmptyPrompt(at);
    syncSoon();
  };
  const bridge = {
    sync,
    restoreItem,
    subscribeStore(listener: () => void) {
      storeListeners.add(listener);
      return () => { storeListeners.delete(listener); };
    },
    storeVersion: () => version,
    prefs: () => prefs,
    subscribePrefs(listener: () => void) {
      prefsListeners.add(listener);
      return () => { prefsListeners.delete(listener); };
    },
    get: (id: string) => {
      const item = state.store.get(id);
      return item?.owner === token ? item : undefined;
    },
    canJump: (agentId: string) => web && !!scrollForAgent(agentId),
    jump: (item: Annotation) => state.jump?.show(item),
    edit: instance.edit,
    remove: instance.remove,
    restore: instance.restore,
    comment: (agentId: string) => state.selection?.openSelectionComment(agentId),
    quick: (agentId: string) => state.selection?.quickAddSelection(agentId),
  };
  state.instances.set(token, instance);
  const stopPrefs = client.subscribe(prefsWatch, {}, (next) => {
    prefs = next;
    prefsListeners.forEach((listener) => listener());
    state.selection?.refresh();
    state.rows?.refresh();
  });
  const dispose = () => {
    for (const stop of queueWatches.values()) stop();
    stopPrefs();
    storeListeners.clear();
    prefsListeners.clear();
    state.instances.delete(token);
    state.store.dropOwner(token);
    if (state.instances.size === 0) {
      if (web) stopUi(state);
      delete (globalThis as unknown as Record<string, unknown>)[GLOBAL_KEY];
    } else {
      state.updateSummary?.();
    }
  };
  if (!web) return { ...bridge, dispose };
  document.addEventListener("pointerup", onPointerUp, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("click", onClick, true);
  const timer = window.setInterval(sync, SYNC_EVERY_MS);

  startUi(state);
  sync();

  const stop = () => {
    window.clearInterval(timer);
    window.clearTimeout(soon);
    window.clearTimeout(later);
    document.removeEventListener("pointerup", onPointerUp, true);
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("click", onClick, true);
    dispose();
  };
  return { ...bridge, dispose: stop };
}

export type AnnotationRuntime = ReturnType<typeof installAnnotations>;

function newId(): string {
  const crypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (crypto?.randomUUID) return crypto.randomUUID();
  return `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}
