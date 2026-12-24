import type { QuoteContext } from "../../shared/format";
import { labelDigit, labelIndexForDigit, sameLabel, toneOf, type NoteLabel } from "../../shared/labels";
import type { NoterPrefs } from "../../shared/settings";
import { captureAnchor, type Anchor } from "../anchor";
import { buildQuoteContext, withSection } from "../context";
import { normalizeComment } from "../edit-plan";
import {
  appendDictation,
  noteTop,
  clickAway,
  hasContent,
  isDraftDirty,
  labelPressSaves,
  MAX_IMAGES,
  toggleLabel,
  type NoteDraft,
} from "../note-plan";
import type { Annotation, NoteChange } from "../store";
import {
  CHAT_SCROLL,
  agentIdFor,
  chatBounds,
  scrollForAgent,
  codeOf,
  elementOf,
  hostMarkdown,
  isVisible,
  paletteAnchorOf,
  paletteFor,
  replyOf,
  rowIndexOf,
  sectionOf,
  visibleAgentIds,
} from "./host";
import { extractBlocks, indexText, offsetIn } from "./text";
import { blobToBase64, canRecord, startRecording, type Recording } from "./voice";

/*
 * The note field: a small box that opens on the selected text, with thumbs,
 * quick labels, dictation and pasted images. With "open on select" off, a bar
 * ("Add to chat", "Copy") comes first, and typing or Space starts the note.
 *
 * Everything lives in a shadow root on `document.body`, so the host's CSS does
 * not restyle it. The text field is the exception: a light-DOM textarea
 * slotted into the shadow tree, because the host's keyboard shortcuts read
 * anything inside a shadow root as not editable (Escape would interrupt the
 * agent, Space would toggle voice). Approach from paseo-quote (MIT).
 *
 * Motion uses transform and opacity only: the voice meter, the auto-save bar
 * and the thumbs never trigger layout.
 */

declare const document: any;
declare const window: any;

/** What a selection becomes once the user adds it. */
export interface Capture {
  agentId: string;
  messageId: string;
  rowIndex: number | null;
  quote: string;
  code: { language: string | null } | null;
  context: QuoteContext | null;
  anchor: Anchor;
  rangeText: string;
  preview: string;
}

export type TextKey = string;
type Params = Record<string, string | number>;
type Audio = { data: string; mimeType: string };

export interface SelectionCallbacks {
  /** Text in the app language. */
  t(key: TextKey, params?: Params): string;
  /** Preferences of the host that owns the agent's chat. */
  prefs(agentId: string | null): NoterPrefs;
  /** The instance that owns the agent's chat, or null when no host claims it. */
  canAnnotate(agentId: string): boolean;
  /** Adds the chip. Resolves to an error message, or null when it worked. */
  add(capture: Capture, draft: NoteDraft): string | null;
  /** Updates an existing note. Resolves to an error message, or null when it worked. */
  edit(id: string, change: NoteChange): string | null;
  /**
   * Deletes a note and its chip from the edit card. `draft` is the comment
   * being typed when it differs from the saved one, kept for Undo.
   * Resolves to an error message, or null when it worked.
   */
  remove(id: string, draft: string | null, from: DeleteOrigin): string | null;
  copy(text: string): Promise<void>;
  transcribe(agentId: string, audio: Audio): Promise<{ text: string } | { error: string }>;
  saveImage(agentId: string, image: Audio): Promise<{ path: string } | { error: string }>;
  focusComposer(agentId: string): void;
  setDraft(range: any | null): void;
  setActive(id: string | null): void;
  rangeFor(annotation: Annotation): any | null;
  annotation(id: string): Annotation | undefined;
  isBadgeEvent(event: any): boolean;
  subscribeStore(listener: () => void): () => void;
}

/** Where the edit card was, so the Undo notice can take its place and colors. */
export interface DeleteOrigin {
  around: { left: number; top: number; width: number; height: number };
  paletteFrom: any;
}

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
  bottom: number;
}

export interface SelectionLayer {
  element: any;
  openSelectionComment(agentId: string): void;
  quickAddSelection(agentId: string): void;
  /** Opens the note for editing, at its passage or, when that is not mounted, at `around`. */
  openEdit(annotation: Annotation, around?: { rect: Rect; paletteFrom: any }): void;
  /** True while the note field (add or edit) is open. */
  isOpen(): boolean;
  /** Labels or preferences changed. */
  refresh(): void;
  dispose(): void;
}

interface Pending {
  capture: Capture;
  range: any;
  first: any;
  last: any;
  anchorElement: any;
}

interface Editing {
  id: string;
  agentId: string;
  original: NoteDraft;
  anchorElement: any;
  /** Where to place the card when the passage is not on screen. */
  fallback: Rect | null;
}

interface Image {
  path: string;
  /** A preview of a pasted image; saved notes only keep the path. */
  url: string | null;
}

type Voice = "idle" | "starting" | "recording" | "transcribing";

const GAP = 8;
const MULTI_CLICK_MS = 320;
const LINE_PX = 19;
const FIELD_LINES = 4;
const NO_SPEECH_MS = 8000;
const MAX_RECORDING_MS = 120_000;
const BARS = [0.55, 1, 0.8, 0.45];

const ICON = {
  quote:
    '<path d="M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/><path d="M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  send: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  trash:
    '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  mic: '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/>',
  tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  spinner: '<path d="M21 12a9 9 0 1 1-6.219-8.56"/>',
} as const;

function svg(paths: string, size = 14): string {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; }
.panel {
  direction: var(--pa-dir);
  font-family: var(--pa-font);
  font-size: 13px;
  line-height: 18px;
  color: var(--pa-fg);
  background: var(--pa-bg);
  border: 1px solid var(--pa-border);
  border-radius: 12px;
  box-shadow: var(--pa-shadow);
  user-select: none;
  -webkit-user-select: none;
}
.bar { display: flex; align-items: center; gap: 2px; padding: 3px; }
.card { display: none; flex-direction: column; gap: 4px; padding: 5px 5px 5px 8px; width: min(300px, calc(100vw - 16px)); }
.panel[data-filled] .card { width: min(360px, calc(100vw - 16px)); }
.panel[data-mode="card"], .panel[data-mode="edit"] { border-radius: 18px; background: var(--pa-field); }
.panel[data-mode="card"] .bar, .panel[data-mode="edit"] .bar { display: none; }
.panel[data-mode="card"] .card, .panel[data-mode="edit"] .card { display: flex; }
button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 5px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}
button:hover:not(:disabled) { background: var(--pa-hover); }
button:disabled { opacity: 0.4; cursor: default; }
.icon-only { padding: 5px 7px; }
.divider { width: 1px; align-self: stretch; margin: 4px 2px; background: var(--pa-border); }
.row { display: flex; align-items: flex-end; gap: 2px; }
slot[name="input"] { display: block; flex: 1 1 auto; min-width: 0; padding: 5px 0 4px; }
.tools { display: flex; align-items: center; gap: 1px; flex: 0 0 auto; }
.panel[data-stacked] .card { padding-inline-start: 10px; }
.panel[data-stacked] .row { flex-wrap: wrap; }
.panel[data-stacked] slot[name="input"] { flex-basis: 100%; padding: 4px 2px 2px 0; }
.panel[data-stacked] .tools { margin-inline-start: auto; }
.tool { width: 28px; height: 28px; padding: 0; justify-content: center; border-radius: 14px; color: var(--pa-muted); font-size: 15px; line-height: 1; }
.tool:hover:not(:disabled) { color: var(--pa-fg); }
.tool[hidden], .delete[hidden] { display: none; }
.mic { position: relative; }
.mic .wave { display: none; }
.mic[data-state="recording"] { color: #ef4444; background: rgba(239, 68, 68, 0.12); }
.mic[data-state="recording"] .glyph { display: none; }
.mic[data-state="recording"] .wave { display: inline-flex; }
.mic[data-state="transcribing"] .glyph, .mic[data-state="starting"] .glyph { animation: spin 0.8s linear infinite; }
.wave { width: 16px; height: 14px; gap: 2px; align-items: center; justify-content: center; contain: strict; }
.wave i { display: block; width: 2px; height: 14px; border-radius: 1px; background: currentColor; transform: scaleY(0.2); will-change: transform; }
@keyframes spin { to { transform: rotate(360deg); } }
.thumbs { position: relative; display: inline-flex; }
.thumbs .alt {
  position: absolute;
  top: 0;
  inset-inline-end: 100%;
  background: var(--pa-field);
  box-shadow: 0 0 0 1px var(--pa-border);
  opacity: 0;
  pointer-events: none;
  transform: translateX(6px) scale(0.85);
  transition: opacity 120ms ease, transform 120ms ease;
}
.thumbs:hover .alt, .thumbs:focus-within .alt { opacity: 1; pointer-events: auto; transform: none; }
.tool[data-on="up"] { background: rgba(34, 197, 94, 0.16); }
.tool[data-on="down"] { background: rgba(239, 68, 68, 0.16); }
.tool[data-on="label"] { background: rgba(139, 92, 246, 0.16); color: var(--pa-fg); }
.tag { align-self: flex-start; display: inline-flex; align-items: center; gap: 4px; padding: 1px 4px 1px 8px; border-radius: 10px; background: rgba(139, 92, 246, 0.16); font-size: 12px; }
.tag[hidden] { display: none; }
.tag button { padding: 2px; border-radius: 8px; color: var(--pa-muted); }
.labels { display: grid; grid-template-columns: 1fr 1fr; gap: 2px; padding: 2px 0; }
.labels[hidden] { display: none; }
.labels button { justify-content: flex-start; padding: 4px 6px; font-weight: 400; font-size: 12px; overflow: hidden; text-overflow: ellipsis; }
.labels button[data-on] { background: var(--pa-hover); font-weight: 600; }
.labels kbd { font: 10px/14px ui-monospace, monospace; min-width: 14px; text-align: center; border-radius: 4px; border: 1px solid var(--pa-border); color: var(--pa-muted); }
.labels .copy { grid-column: 1 / -1; color: var(--pa-muted); }
.images { display: flex; flex-wrap: wrap; gap: 4px; }
.images:empty { display: none; }
.image { position: relative; width: 40px; height: 40px; border-radius: 8px; overflow: hidden; border: 1px solid var(--pa-border); background: var(--pa-hover); display: inline-flex; align-items: center; justify-content: center; font-size: 10px; color: var(--pa-muted); }
.image img { width: 100%; height: 100%; object-fit: cover; }
.image button { position: absolute; top: 1px; inset-inline-end: 1px; padding: 1px; border-radius: 6px; background: rgba(0, 0, 0, 0.55); color: #fff; }
.status { display: flex; align-items: center; gap: 6px; padding: 0 4px; font-size: 11px; color: var(--pa-muted); }
.status[hidden] { display: none; }
.error { color: var(--pa-danger); font-size: 12px; padding: 0 4px; overflow-wrap: anywhere; }
.error:empty { display: none; }
.primary { flex: 0 0 auto; width: 28px; height: 28px; padding: 0; justify-content: center; border-radius: 14px; margin-inline-start: 2px; background: var(--pa-fg); color: var(--pa-primary-fg); transition: opacity 120ms ease; }
.primary:hover:not(:disabled) { background: var(--pa-fg); opacity: 0.88; }
.primary[data-tone="muted"] { background: var(--pa-faint); }
.delete { flex: 0 0 auto; width: 28px; height: 28px; padding: 0; justify-content: center; border-radius: 14px; color: var(--pa-muted); }
.delete:hover:not(:disabled) { color: var(--pa-danger); }
@media (prefers-reduced-motion: reduce) {
  .thumbs .alt { transition: none; }
  .mic .glyph { animation: none !important; }
}
`;

export function installSelection(callbacks: SelectionCallbacks): SelectionLayer {
  const host = document.createElement("div");
  host.setAttribute("data-fdx-noter-bar", "");
  for (const [property, value] of [
    ["position", "fixed"],
    ["top", "0"],
    ["left", "0"],
    ["z-index", "5000"],
    ["display", "none"],
    ["margin", "0"],
    ["padding", "0"],
  ] as const) {
    host.style.setProperty(property, value, "important");
  }
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>${STYLE}</style>
<div class="panel" data-mode="bar">
  <div class="bar" role="toolbar">
    <button data-action="add">${svg(ICON.quote)}<span class="label-add"></span></button>
    <span class="divider"></span>
    <button data-action="copy" class="icon-only">${svg(ICON.copy)}</button>
  </div>
  <div class="card">
    <span class="tag" hidden><span class="tag-text"></span><button data-action="clear-label">${svg(ICON.x, 11)}</button></span>
    <div class="row">
      <slot name="input"></slot>
      <div class="tools">
        <button data-action="mic" class="tool mic" data-state="idle"><span class="glyph">${svg(ICON.mic)}</span><span class="wave">${BARS.map(() => "<i></i>").join("")}</span></button>
        <span class="thumbs"><button data-action="label" class="tool face"></button><button data-action="label" class="tool alt"></button></span>
        <button data-action="more" class="tool">${svg(ICON.tag)}</button>
        <button data-action="delete" class="delete" hidden>${svg(ICON.trash)}</button>
        <button data-action="submit" class="primary">${svg(ICON.send)}</button>
      </div>
    </div>
    <div class="labels" hidden></div>
    <div class="images"></div>
    <div class="status" hidden><span class="status-text"></span></div>
    <span class="error" role="alert"></span>
  </div>
</div>`;
  const panel = shadow.querySelector(".panel");
  const bar = shadow.querySelector(".bar");
  const error = shadow.querySelector(".error");
  const tag = shadow.querySelector(".tag");
  const labelsMenu = shadow.querySelector(".labels");
  const imagesBox = shadow.querySelector(".images");
  const status = shadow.querySelector(".status");
  const statusText = shadow.querySelector(".status-text");
  const mic = shadow.querySelector(".mic");
  const bars = Array.from(shadow.querySelectorAll(".wave i")) as any[];
  const face = shadow.querySelector(".thumbs .face");
  const alt = shadow.querySelector(".thumbs .alt");
  const button = (action: string) => shadow.querySelector(`[data-action="${action}"]`);

  const field = document.createElement("textarea");
  field.setAttribute("slot", "input");
  field.setAttribute("spellcheck", "true");
  field.rows = 1;
  for (const [property, value] of [
    ["all", "unset"],
    ["display", "block"],
    ["box-sizing", "border-box"],
    ["flex", "1 1 auto"],
    ["width", "100%"],
    ["min-width", "0"],
    ["min-height", `${LINE_PX}px`],
    ["max-height", `${LINE_PX * FIELD_LINES}px`],
    ["padding", "0 6px 0 2px"],
    ["color", "var(--pa-fg)"],
    ["font-family", "var(--pa-font)"],
    ["font-size", "13px"],
    ["line-height", `${LINE_PX}px`],
    ["white-space", "pre-wrap"],
    ["overflow-wrap", "anywhere"],
    ["overflow-y", "auto"],
    ["overflow-x", "hidden"],
    ["field-sizing", "content"],
    ["user-select", "text"],
    ["-webkit-user-select", "text"],
    ["cursor", "text"],
  ] as const) {
    field.style.setProperty(property, value, "important");
  }
  host.appendChild(field);
  document.body.appendChild(host);

  type Mode = "hidden" | "bar" | "card" | "edit";
  let mode: Mode = "hidden";
  let disposed = false;
  let pending: Pending | null = null;
  let editing: Editing | null = null;
  let label: NoteLabel | null = null;
  let images: Image[] = [];
  let voice: Voice = "idle";
  let recording: Recording | null = null;
  /** Bumped on every open and close: late async results for an old note are dropped. */
  let session = 0;
  let scheduled = 0;
  let flash = 0;
  let removing = false;
  let busyImages = 0;

  const agentId = () => editing?.agentId ?? pending?.capture.agentId ?? null;
  const prefs = () => callbacks.prefs(agentId());
  const labels = () => prefs().labels;
  const voiceEnabled = () => prefs().voice !== "off" && canRecord();
  const draft = (): NoteDraft => ({ comment: field.value, label, images: images.map((image) => image.path) });
  const dirty = () =>
    mode === "edit" && editing ? isDraftDirty(editing.original, draft()) : mode === "card" && hasContent(draft());

  // ---------------------------------------------------------------------------
  // Rendering

  const setStatus = (text: string) => {
    statusText.textContent = text;
    status.hidden = !text;
  };

  const renderSubmit = () => {
    const submit = button("submit");
    const filled = field.value.length > 0;
    panel.toggleAttribute("data-filled", filled);
    field.style.setProperty("white-space", filled ? "pre-wrap" : "pre", "important");
    // Once stacked the text stays stacked until emptied, otherwise the wider line unwraps it and it flips back.
    if (!filled) panel.removeAttribute("data-stacked");
    else if (field.value.includes("\n") || field.scrollHeight > LINE_PX + 1) panel.setAttribute("data-stacked", "");
    if (mode !== "card" && mode !== "edit") return submit.removeAttribute("data-tone");
    const solid = mode === "card" ? hasContent(draft()) : dirty();
    submit.setAttribute("data-tone", solid ? "solid" : "muted");
  };

  const renderThumbs = () => {
    const list = labels();
    const up = list[0] ?? null;
    const down = list[1] ?? null;
    const downActive = down !== null && sameLabel(label, down);
    const main = downActive ? down : up;
    const other = downActive ? up : down;
    const paint = (target: any, item: NoteLabel | null) => {
      target.hidden = item === null;
      if (!item) return;
      const index = list.indexOf(item);
      target.dataset.index = String(index);
      target.textContent = item.emoji;
      const digit = labelDigit(index);
      const title = digit ? `${item.text} (Alt+${digit})` : item.text;
      target.setAttribute("title", title);
      target.setAttribute("aria-label", title);
      const on = sameLabel(label, item) ? toneOf(item) : null;
      if (on) target.dataset.on = on;
      else delete target.dataset.on;
    };
    paint(face, main);
    paint(alt, other);
  };

  const renderTag = () => {
    const list = labels();
    const thumb = list.slice(0, 2).some((item) => sameLabel(item, label));
    tag.hidden = !label || thumb;
    shadow.querySelector(".tag-text").textContent = label ? `${label.emoji} ${label.text}` : "";
    const more = button("more");
    if (label && !thumb) more.dataset.on = "label";
    else delete more.dataset.on;
  };

  const renderLabelsMenu = () => {
    if (labelsMenu.hidden) return;
    const list = labels();
    labelsMenu.innerHTML = "";
    list.forEach((item, index) => {
      const entry = document.createElement("button");
      entry.dataset.action = "label";
      entry.dataset.index = String(index);
      if (sameLabel(label, item)) entry.dataset.on = "";
      const digit = labelDigit(index);
      if (digit) {
        const kbd = document.createElement("kbd");
        kbd.textContent = digit;
        entry.appendChild(kbd);
      }
      entry.appendChild(document.createTextNode(` ${item.emoji} ${item.text}`));
      if (item.tip) entry.setAttribute("title", item.tip);
      labelsMenu.appendChild(entry);
    });
    if (mode === "card") {
      const copy = document.createElement("button");
      copy.dataset.action = "copy-quote";
      copy.className = "copy";
      copy.innerHTML = `${svg(ICON.copy, 12)}<span></span>`;
      copy.querySelector("span").textContent = callbacks.t("noter.field.copy");
      labelsMenu.appendChild(copy);
    }
  };

  const renderImages = () => {
    imagesBox.innerHTML = "";
    images.forEach((image, index) => {
      const box = document.createElement("span");
      box.className = "image";
      box.setAttribute("title", image.path);
      if (image.url) {
        const img = document.createElement("img");
        img.src = image.url;
        img.alt = "";
        box.appendChild(img);
      } else {
        box.textContent = image.path.split(/[\\/]/).pop()?.split(".").pop()?.toUpperCase() ?? "IMG";
      }
      const remove = document.createElement("button");
      remove.dataset.action = "remove-image";
      remove.dataset.index = String(index);
      remove.setAttribute("aria-label", callbacks.t("noter.image.remove"));
      remove.innerHTML = svg(ICON.x, 10);
      box.appendChild(remove);
      imagesBox.appendChild(box);
    });
  };

  const renderMic = () => {
    mic.hidden = !voiceEnabled();
    mic.dataset.state = voice;
    if (voice === "starting" || voice === "transcribing") mic.querySelector(".glyph").innerHTML = svg(ICON.spinner);
    else mic.querySelector(".glyph").innerHTML = svg(ICON.mic);
    const title = callbacks.t(voice === "recording" ? "noter.voice.stop" : "noter.voice.start");
    mic.setAttribute("title", title);
    mic.setAttribute("aria-label", title);
    if (voice !== "recording") for (const bar of bars) bar.style.transform = "scaleY(0.2)";
  };

  const fillText = () => {
    bar.setAttribute("aria-label", callbacks.t("bar.label"));
    shadow.querySelector(".label-add").textContent = callbacks.t("bar.add");
    button("copy").setAttribute("title", callbacks.t("bar.copy"));
    button("copy").setAttribute("aria-label", callbacks.t("bar.copy"));
    const submitLabel = callbacks.t(mode === "edit" ? "card.save" : "noter.field.send");
    button("submit").setAttribute("title", submitLabel);
    button("submit").setAttribute("aria-label", submitLabel);
    const deleteLabel = callbacks.t("card.delete");
    button("delete").setAttribute("title", `${deleteLabel} (${deleteShortcut()})`);
    button("delete").setAttribute("aria-label", deleteLabel);
    button("delete").hidden = mode !== "edit";
    button("more").setAttribute("title", callbacks.t("noter.labels.more"));
    button("more").setAttribute("aria-label", callbacks.t("noter.labels.more"));
    shadow.querySelector('[data-action="clear-label"]').setAttribute("aria-label", callbacks.t("noter.labels.clear"));
    field.placeholder = callbacks.t(voiceEnabled() ? "noter.field.placeholderVoice" : "noter.field.placeholder");
  };

  const renderAll = () => {
    fillText();
    renderThumbs();
    renderTag();
    renderLabelsMenu();
    renderImages();
    renderMic();
    renderSubmit();
  };

  // ---------------------------------------------------------------------------
  // Placement

  const place = (anchor: any, prefer: "above" | "below") => {
    const source = pending?.anchorElement ?? editing?.anchorElement;
    const id = agentId();
    const scroller = (source?.isConnected && source.closest(CHAT_SCROLL)) || (id && scrollForAgent(id));
    const bounds = scroller ? chatBounds(scroller) : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    panel.style.maxHeight = `${Math.max(0, bounds.bottom - bounds.top - GAP * 2)}px`;
    panel.style.maxWidth = `${Math.max(0, bounds.right - bounds.left - GAP * 2)}px`;
    panel.style.overflow = "auto";
    const width = panel.offsetWidth;
    const left = clamp(anchor.left + anchor.width / 2 - width / 2, bounds.left + GAP, bounds.right - width - GAP);
    const top = noteTop(anchor, panel.offsetHeight, bounds, prefer, GAP);
    host.style.setProperty("left", `${Math.round(left)}px`, "important");
    host.style.setProperty("top", `${Math.round(top)}px`, "important");
  };

  const editAnchor = (): any | null => {
    if (!editing) return null;
    const latest = callbacks.annotation(editing.id);
    const range = latest ? callbacks.rangeFor(latest) : null;
    if (range) {
      const rect = range.getBoundingClientRect();
      const scroller = elementOf(range.startContainer)?.closest(CHAT_SCROLL);
      if (scroller && isVisible(scroller) && (rect.width > 0 || rect.height > 0)) {
        const bounds = chatBounds(scroller);
        if (rect.bottom >= bounds.top && rect.top <= bounds.bottom) return rect;
      }
    }
    return editing.fallback;
  };

  /** Keeps the card on its text after it grows or the page moves. */
  const reposition = () => {
    if (mode === "card" && pending) {
      const rects = Array.from(pending.range.getClientRects()) as any[];
      const last = rects[rects.length - 1];
      const scroller = pending.anchorElement.closest(CHAT_SCROLL);
      const bounds = scroller && chatBounds(scroller);
      const visible = last && (last.width > 0 || last.height > 0) &&
        (!bounds || (last.bottom > bounds.top && last.top < bounds.bottom));
      if (!visible && !dirty() && voice === "idle" && !busyImages) return hide();
      place(last ?? pending.last, "below");
    } else if (mode === "edit" && editing) {
      const anchor = editAnchor();
      if (anchor) place(anchor, "above");
    }
  };

  // ---------------------------------------------------------------------------
  // Voice

  const drawLevel = (level: number) => {
    bars.forEach((bar, index) => {
      const scale = Math.max(0.2, Math.min(1, 0.2 + level * BARS[index]! * 1.6)).toFixed(2);
      if (bar.dataset.scale === scale) return;
      bar.dataset.scale = scale;
      bar.style.transform = `scaleY(${scale})`;
    });
  };

  const sayNothingHeard = (at: number) => {
    setStatus(callbacks.t("noter.voice.nothing"));
    window.clearTimeout(flash);
    flash = window.setTimeout(() => {
      if (at === session && voice === "idle") setStatus("");
    }, 1600);
  };

  let enterWhileTranscribing = false;
  const stopVoice = async (saveAfter = false, fromEnter = false) => {
    const current = recording;
    if (!current || voice !== "recording") return;
    const at = session;
    const target = agentId();
    recording = null;
    enterWhileTranscribing = fromEnter;
    voice = "transcribing";
    renderMic();
    setStatus(callbacks.t("noter.voice.transcribing"));
    const audio = await current.stop();
    if (at !== session) return;
    if (!audio || !target) {
      voice = "idle";
      renderMic();
      sayNothingHeard(at);
      return;
    }
    const result = await callbacks.transcribe(target, audio);
    if (at !== session) return;
    voice = "idle";
    renderMic();
    setStatus("");
    if ("error" in result) {
      error.textContent = callbacks.t("noter.voice.failed", { reason: result.error });
      return;
    }
    field.value = appendDictation(field.value, result.text);
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    renderSubmit();
    reposition();
    if (saveAfter || enterWhileTranscribing || (prefs().autoSave && result.text.trim())) submit(enterWhileTranscribing);
  };

  const cancelVoice = () => {
    recording?.cancel();
    recording = null;
    if (voice !== "idle") {
      voice = "idle";
      renderMic();
      setStatus("");
    }
  };

  const startVoice = async () => {
    if (voice !== "idle" || !voiceEnabled() || (mode !== "card" && mode !== "edit")) return;
    const at = session;
    voice = "starting";
    error.textContent = "";
    renderMic();
    const silenceMs = prefs().voiceSilenceMs;
    const result = await startRecording({
      onLevel: drawLevel,
      silenceMs,
      onSilence: () => void stopVoice(),
      noSpeechMs: NO_SPEECH_MS,
      onNoSpeech: () => {
        if (at !== session) return;
        cancelVoice();
        sayNothingHeard(at);
      },
      maxMs: MAX_RECORDING_MS,
    });
    if (typeof result === "string") {
      if (at !== session) return;
      voice = "idle";
      renderMic();
      error.textContent = callbacks.t(result === "denied" ? "noter.voice.denied" : "noter.voice.unsupported");
      return;
    }
    if (at !== session || voice !== "starting") {
      result.cancel();
      return;
    }
    recording = result;
    voice = "recording";
    renderMic();
    setStatus(callbacks.t("noter.voice.listening"));
  };

  const toggleVoice = () => {
    if (voice === "recording") void stopVoice();
    else if (voice === "idle") void startVoice();
  };

  // ---------------------------------------------------------------------------
  // Opening and closing

  const resetDraft = () => {
    cancelVoice();
    for (const image of images) if (image.url) window.URL?.revokeObjectURL?.(image.url);
    images = [];
    label = null;
    busyImages = 0;
    field.value = "";
    panel.removeAttribute("data-stacked");
    error.textContent = "";
    setStatus("");
    labelsMenu.hidden = true;
  };

  const hide = () => {
    window.clearTimeout(flash);
    session += 1;
    resetDraft();
    mode = "hidden";
    pending = null;
    editing = null;
    button("submit").removeAttribute("data-tone");
    panel.setAttribute("data-mode", "bar");
    host.style.setProperty("display", "none", "important");
    callbacks.setDraft(null);
    callbacks.setActive(null);
  };

  const applyPalette = (anchor: any) => {
    for (const [name, value] of paletteFor(paletteAnchorOf(anchor))) host.style.setProperty(name, value);
  };

  const showBar = (next: Pending) => {
    window.clearTimeout(flash);
    if (mode === "card" || mode === "edit") hide();
    pending = next;
    editing = null;
    mode = "bar";
    fillText();
    panel.setAttribute("data-mode", "bar");
    button("copy").innerHTML = svg(ICON.copy);
    applyPalette(next.anchorElement);
    callbacks.setActive(null);
    host.style.setProperty("display", "block", "important");
    place(next.first, "above");
  };

  /** Opens the note field on the pending selection. `start` is a first typed character, or "voice". */
  const openCard = (start?: string) => {
    if (!pending) return;
    window.clearTimeout(flash);
    session += 1;
    resetDraft();
    editing = null;
    mode = "card";
    panel.setAttribute("data-mode", "card");
    applyPalette(pending.anchorElement);
    host.style.setProperty("display", "block", "important");
    renderAll();
    callbacks.setActive(null);
    callbacks.setDraft(pending.range);
    place(pending.last, "below");
    if (start && start !== "voice") field.value = start;
    renderSubmit();
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    if (start === "voice" || (start === undefined && prefs().voice === "auto")) void startVoice();
  };

  const openEdit = (target: Annotation, around?: { rect: Rect; paletteFrom: any }) => {
    if (mode === "edit" && editing) {
      if (dirty()) {
        field.focus({ preventScroll: true });
        return;
      }
      if (editing.id === target.id) {
        hide();
        return;
      }
    }
    const range = callbacks.rangeFor(target);
    const anchorElement = range ? elementOf(range.startContainer) : null;
    if ((!range || !anchorElement) && !around) return;
    window.clearTimeout(flash);
    session += 1;
    resetDraft();
    pending = null;
    const original: NoteDraft = { comment: target.comment, label: target.label ?? null, images: target.images ?? [] };
    editing = {
      id: target.id,
      agentId: target.agentId,
      original,
      anchorElement: anchorElement ?? around!.paletteFrom,
      fallback: around?.rect ?? null,
    };
    mode = "edit";
    panel.setAttribute("data-mode", "edit");
    applyPalette(editing.anchorElement);
    label = original.label;
    images = original.images.map((path) => ({ path, url: null }));
    field.value = target.comment;
    host.style.setProperty("display", "block", "important");
    renderAll();
    callbacks.setDraft(null);
    callbacks.setActive(target.id);
    place(editAnchor() ?? (range ? range.getBoundingClientRect() : around!.rect), "above");
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  };

  // ---------------------------------------------------------------------------
  // Actions

  const submit = (fromEnter = false) => {
    if (voice === "transcribing" && fromEnter) {
      enterWhileTranscribing = true;
      return;
    }
    if (voice === "recording") {
      void stopVoice(true, fromEnter);
      return;
    }
    if (voice !== "idle" || busyImages > 0) return;
    if (mode === "edit") {
      if (!editing) return;
      const target = editing.agentId;
      if (!dirty()) {
        hide();
        if (fromEnter) callbacks.focusComposer(target);
        return;
      }
      const next = draft();
      const message = callbacks.edit(editing.id, {
        comment: normalizeComment(next.comment),
        label: next.label,
        images: [...next.images],
      });
      if (message) {
        error.textContent = message;
        return;
      }
      hide();
      if (fromEnter) callbacks.focusComposer(target);
      return;
    }
    if (!pending) return;
    const target = pending.capture.agentId;
    const message = callbacks.add(pending.capture, draft());
    if (message) {
      error.textContent = message;
      return;
    }
    window.getSelection()?.removeAllRanges();
    hide();
    if (fromEnter || callbacks.prefs(target).focusComposer) callbacks.focusComposer(target);
  };

  const pressLabel = (index: number) => {
    const item = labels()[index];
    if (!item || (mode !== "card" && mode !== "edit")) return;
    label = toggleLabel(label, item);
    labelsMenu.hidden = true;
    renderThumbs();
    renderTag();
    renderSubmit();
    reposition();
    if (labelPressSaves(mode, draft(), voice !== "idle" || busyImages > 0)) submit();
    else field.focus({ preventScroll: true });
  };

  const remove = () => {
    if (mode !== "edit" || !editing) return;
    const { id, original, anchorElement } = editing;
    const draftComment = normalizeComment(original.comment) !== normalizeComment(field.value) ? normalizeComment(field.value) : null;
    const rect = panel.getBoundingClientRect();
    const around = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    let message: string | null;
    removing = true;
    try {
      message = callbacks.remove(id, draftComment, { around, paletteFrom: paletteAnchorOf(anchorElement) });
    } finally {
      removing = false;
    }
    if (message) {
      error.textContent = message;
      return;
    }
    hide();
  };

  const copyQuote = () => {
    const text = (pending?.capture.quote ?? "").trim();
    if (!text) return;
    const at = session;
    void callbacks
      .copy(text)
      .then(() => {
        if (disposed || at !== session) return;
        if (mode === "bar") {
          const target = button("copy");
          target.innerHTML = svg(ICON.check);
          target.setAttribute("title", callbacks.t("bar.copied"));
          window.clearTimeout(flash);
          flash = window.setTimeout(hide, 700);
        } else if (mode === "card" && voice === "idle") {
          setStatus(callbacks.t("bar.copied"));
          window.clearTimeout(flash);
          flash = window.setTimeout(() => {
            if (at === session && voice === "idle") setStatus("");
          }, 1200);
        }
      })
      .catch(() => {
        // The clipboard refused; leave things as they are.
      });
  };

  const attachImage = async (file: any) => {
    const target = agentId();
    if (!target) return;
    if (images.length + busyImages >= MAX_IMAGES) {
      error.textContent = callbacks.t("noter.image.limit", { count: MAX_IMAGES });
      return;
    }
    const at = session;
    busyImages += 1;
    setStatus(callbacks.t("noter.image.attaching"));
    let result: { path: string } | { error: string };
    try {
      result = await callbacks.saveImage(target, { data: await blobToBase64(file), mimeType: file.type });
    } catch (cause) {
      result = { error: cause instanceof Error ? cause.message : String(cause) };
    }
    if (at !== session) return;
    busyImages -= 1;
    if (busyImages === 0 && voice === "idle") setStatus("");
    if ("error" in result) {
      error.textContent = callbacks.t("noter.image.failed", { reason: result.error });
      return;
    }
    images.push({ path: result.path, url: window.URL?.createObjectURL?.(file) ?? null });
    renderImages();
    renderSubmit();
    reposition();
  };

  const actions: Record<string, (target: any) => void> = {
    add: () => openCard(),
    copy: copyQuote,
    "copy-quote": copyQuote,
    submit: () => submit(),
    delete: remove,
    mic: toggleVoice,
    more: () => {
      labelsMenu.hidden = !labelsMenu.hidden;
      renderLabelsMenu();
      reposition();
      field.focus({ preventScroll: true });
    },
    label: (target) => pressLabel(Number(target.dataset.index)),
    "clear-label": () => {
      label = null;
      renderThumbs();
      renderTag();
      renderLabelsMenu();
      renderSubmit();
      reposition();
      field.focus({ preventScroll: true });
    },
    "remove-image": (target) => {
      const [removed] = images.splice(Number(target.dataset.index), 1);
      if (removed?.url) window.URL?.revokeObjectURL?.(removed.url);
      renderImages();
      renderSubmit();
      reposition();
      field.focus({ preventScroll: true });
    },
  };

  // A press inside the panel must not move the caret, or the page selection is
  // gone by the time the click lands. The slotted field needs focus, so it is exempt.
  const onPanelPointerDown = (event: any) => {
    if (event.target !== field) event.preventDefault();
  };
  const onPanelClick = (event: any) => {
    const target = elementOf(event.target)?.closest("button[data-action]");
    const action = target?.getAttribute("data-action");
    if (action && !target.disabled) actions[action]?.(target);
  };
  panel.addEventListener("mousedown", onPanelPointerDown);
  panel.addEventListener("click", onPanelClick);

  const onFieldKeyDown = (event: any) => {
    // Korean, Japanese and Chinese input methods confirm a word with Enter.
    if (event.isComposing || event.keyCode === 229) return;
    const stop = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (event.key === "Escape") {
      stop();
      if (!labelsMenu.hidden) {
        labelsMenu.hidden = true;
        reposition();
      } else if (voice === "recording" || voice === "starting") {
        cancelVoice();
      } else {
        hide();
      }
      return;
    }
    const digit = /^Digit([0-9])$/.exec(event.code ?? "");
    if (digit && event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
      const index = labelIndexForDigit(digit[1]!);
      if (index !== null && labels()[index]) {
        stop();
        pressLabel(index);
      }
      return;
    }
    if (event.key === " " && !event.metaKey && !event.ctrlKey && !event.altKey &&
        (voice === "recording" || (field.value === "" && voiceEnabled()))) {
      stop();
      if (!event.repeat) toggleVoice();
      return;
    }
    if (voice === "recording" && event.key.length === 1 && !event.metaKey && !event.ctrlKey) {
      // Typing while dictating: keep what was said and let the key through.
      void stopVoice();
    }
    const mod = event.metaKey || event.ctrlKey;
    if (mode === "card" && mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "c" &&
        field.selectionStart === field.selectionEnd) {
      stop();
      copyQuote();
      return;
    }
    if (mode === "edit" && event.key === "Backspace" && mod && !event.altKey && !event.shiftKey) {
      stop();
      remove();
      return;
    }
    if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
    stop();
    submit(true);
  };
  const onFieldInput = () => {
    renderSubmit();
    reposition();
    // The browser scrolls only as far as the caret, which leaves a sliver of the line above.
    if (field.selectionEnd === field.value.length) field.scrollTop = field.scrollHeight;
  };
  const onFieldPaste = (event: any) => {
    const files = (Array.from(event.clipboardData?.items ?? []) as any[])
      .filter((item) => item.kind === "file" && /^image\//.test(item.type))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (!files.length) return;
    event.preventDefault();
    for (const file of files) void attachImage(file);
  };
  field.addEventListener("keydown", onFieldKeyDown);
  field.addEventListener("input", onFieldInput);
  field.addEventListener("paste", onFieldPaste);

  const fromShortcut = (target: string, quick: boolean) => {
    if (mode === "card" || mode === "edit") return;
    const next = readSelection(host, callbacks);
    if (!next || next.capture.agentId !== target) return;
    showBar(next);
    if (!quick) return openCard("");
    const message = callbacks.add(next.capture, { comment: "", label: null, images: [] });
    if (message) {
      openCard("");
      error.textContent = message;
      return;
    }
    window.getSelection()?.removeAllRanges();
    hide();
    if (callbacks.prefs(target).focusComposer) callbacks.focusComposer(target);
  };

  let keyboardSelection = false;
  const evaluate = () => {
    scheduled = 0;
    const byKeyboard = keyboardSelection;
    keyboardSelection = false;
    if (mode === "card" || mode === "edit") return;
    const next = readSelection(host, callbacks);
    if (!next) {
      if (mode === "bar") hide();
      return;
    }
    // Extending a selection with Shift+arrows keeps the bar, so the keys stay with the page.
    if (!byKeyboard && callbacks.prefs(next.capture.agentId).openOnSelect) {
      pending = next;
      openCard();
    } else {
      showBar(next);
    }
  };
  const schedule = () => {
    if (scheduled === 0) scheduled = window.setTimeout(evaluate, 0);
  };

  const inside = (event: any) => event.target !== null && host.contains(event.target);

  const contextPress = (event: any) => event.button === 2 || (event.button === 0 && event.ctrlKey);
  let multiClick = 0;
  const onPointerDown = (event: any) => {
    window.clearTimeout(multiClick);
    if (contextPress(event)) {
      window.clearTimeout(scheduled);
      scheduled = 0;
      keyboardSelection = false;
      if (inside(event) || mode !== "card" || !pending) return;
      // Autofocus replaces the native selection with a painted draft. Electron
      // needs the real range before the context menu opens, not on pointerup.
      const { range } = pending;
      if (!range.startContainer.isConnected) return;
      for (const rect of range.getClientRects()) {
        if (event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom) continue;
        field.blur();
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range.cloneRange());
        break;
      }
      return;
    }
    if (inside(event) || callbacks.isBadgeEvent(event) || mode === "hidden") return;
    if (mode === "bar") return hide();
    // A dictation in progress survives a stray click; Escape cancels it.
    if (voice !== "idle") return;
    const outcome = clickAway(dirty(), prefs().autoSave);
    if (outcome === "keep") return;
    if (outcome === "save") return submit();
    hide();
  };
  const onPointerUp = (event: any) => {
    if (contextPress(event) || inside(event) || callbacks.isBadgeEvent(event)) return;
    // A double click can still become a triple click; opening the field now would steal its selection.
    if (event.detail === 2) multiClick = window.setTimeout(schedule, MULTI_CLICK_MS);
    else schedule();
  };
  const onKeyUp = (event: any) => {
    if (event.shiftKey && !inside(event)) {
      keyboardSelection = true;
      schedule();
    }
  };
  const onSelectionChange = () => {
    if (mode !== "bar") return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) hide();
  };
  /** With the bar up, typing starts a note and Space starts dictating one. */
  const onDocKeyDown = (event: any) => {
    if (mode !== "bar" || !pending || inside(event)) return;
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
    if (isEditable(document.activeElement)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === " " && event.repeat) return;
    openCard(event.key === " " ? (voiceEnabled() ? "voice" : "") : event.key);
  };
  const onViewportChange = () => {
    if (mode === "bar" && pending) {
      const first = pending.range.getClientRects()[0];
      const scroller = pending.anchorElement.closest(CHAT_SCROLL);
      const bounds = scroller && chatBounds(scroller);
      if (!first || (bounds && (first.bottom <= bounds.top || first.top >= bounds.bottom))) return hide();
      place(first, "above");
    } else if (mode === "card" && pending) {
      reposition();
    } else if (mode === "edit" && editing) {
      if (!visibleAgentIds().includes(editing.agentId)) {
        if (!dirty()) hide();
        return;
      }
      const anchor = editAnchor();
      if (anchor) place(anchor, "above");
      else if (!dirty() && voice === "idle" && !busyImages) hide();
      else {
        const rect = panel.getBoundingClientRect();
        place({ left: rect.left, width: rect.width, top: rect.bottom + GAP, bottom: rect.bottom + GAP }, "above");
      }
    }
  };

  const onStoreChange = () => {
    if (removing || mode !== "edit" || !editing) return;
    if (callbacks.annotation(editing.id)) return;
    if (dirty()) {
      error.textContent = callbacks.t("errors.annotationGone");
      return;
    }
    hide();
  };
  const unsubscribeStore = callbacks.subscribeStore(onStoreChange);

  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("pointerup", onPointerUp, true);
  document.addEventListener("keyup", onKeyUp, true);
  document.addEventListener("keydown", onDocKeyDown, true);
  document.addEventListener("selectionchange", onSelectionChange);
  window.addEventListener("scroll", onViewportChange, true);
  window.addEventListener("resize", onViewportChange);

  return {
    element: host,
    openEdit,
    openSelectionComment: (target) => fromShortcut(target, false),
    quickAddSelection: (target) => fromShortcut(target, true),
    isOpen: () => mode === "card" || mode === "edit",
    refresh() {
      if (mode === "card" || mode === "edit") renderAll();
      else if (mode === "bar") fillText();
    },
    dispose() {
      disposed = true;
      session += 1;
      resetDraft();
      unsubscribeStore();
      window.clearTimeout(scheduled);
      window.clearTimeout(multiClick);
      window.clearTimeout(flash);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("keyup", onKeyUp, true);
      document.removeEventListener("keydown", onDocKeyDown, true);
      document.removeEventListener("selectionchange", onSelectionChange);
      window.removeEventListener("scroll", onViewportChange, true);
      window.removeEventListener("resize", onViewportChange);
      panel.removeEventListener("mousedown", onPanelPointerDown);
      panel.removeEventListener("click", onPanelClick);
      field.removeEventListener("keydown", onFieldKeyDown);
      field.removeEventListener("input", onFieldInput);
      field.removeEventListener("paste", onFieldPaste);
      callbacks.setDraft(null);
      callbacks.setActive(null);
      host.remove();
    },
  };
}

/**
 * The live selection as a capture, or null unless it is non-empty, sits inside
 * one reply body, and the reply's chat belongs to a host this plugin runs on.
 */
function readSelection(ignore: any, callbacks: SelectionCallbacks): Pending | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const selectionText = String(selection.toString());
  const preview = selectionText.trim();
  if (!preview) return null;

  const range = selection.getRangeAt(0);
  const start = elementOf(range.startContainer);
  if (!start || ignore.contains(start)) return null;
  const reply = replyOf(range.startContainer);
  const endReply = replyOf(range.endContainer);
  if (!reply || !endReply || endReply.root !== reply.root) return null;

  const agentId = agentIdFor(reply.row);
  if (!agentId || !callbacks.canAnnotate(agentId)) return null;

  const rects = Array.from(range.getClientRects()) as any[];
  const bounds = range.getBoundingClientRect();
  const first = rects[0] ?? bounds;
  const last = rects[rects.length - 1] ?? bounds;
  if (first.width === 0 && first.height === 0) return null;

  const index = indexText(reply.root);
  const from = offsetIn(reply.root, range.startContainer, range.startOffset);
  const to = offsetIn(reply.root, range.endContainer, range.endOffset);
  const rangeText = String(range.toString());
  const context = withSection(buildQuoteContext(extractBlocks(index), index.text, from, to), sectionOf(reply.root));

  return {
    capture: {
      agentId,
      messageId: reply.messageId,
      rowIndex: rowIndexOf(reply.row),
      // Without the host's copy handler (a plugin row with no `assistant-message`),
      // the selection's own text keeps line breaks that the joined text nodes lose.
      quote: hostMarkdown(start) ?? selectionText,
      code: codeOf(range),
      context,
      anchor: captureAnchor(index.text, from, to),
      rangeText,
      preview,
    },
    range: range.cloneRange(),
    first,
    last,
    anchorElement: start,
  };
}

function isEditable(element: any): boolean {
  if (!element || element === document.body) return false;
  if (element.isContentEditable) return true;
  const tag = String(element.tagName ?? "").toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select";
}

/** The delete shortcut as the platform writes it. */
function deleteShortcut(): string {
  const platform = String(window.navigator?.userAgentData?.platform ?? window.navigator?.platform ?? "");
  return /mac|iphone|ipad/i.test(platform) ? "⌘⌫" : "Ctrl+Backspace";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}
