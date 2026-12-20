import { toneOf } from "../../shared/labels";
import { plainText } from "../../shared/format";
import type { Annotation } from "../store";
import {
  composerEditorOf,
  composerInputs,
  elementOf,
  paletteFor,
  ROWS_CSS,
  ROWS_HOST_ATTRIBUTE,
  trayEntryCount,
} from "./host";

/*
 * Notes listed inside the message box, above the text, so it is plain what
 * goes out with the next message. Desktop and web only.
 *
 * The list is a node of ours with a shadow root, inserted right before
 * Paseo's attachment tray; no Paseo node is changed. When every attachment is
 * a note, a sibling rule hides the tray, so the chips are not listed twice.
 * A re-render that drops the node is repaired on the next sync. Content is
 * rewritten only when what it shows changed, and nothing animates layout.
 */

declare const document: any;
declare const window: any;

export interface RowsOptions {
  t(key: string, params?: Record<string, string | number>): string;
  /** This agent's notes in chip order, or null when rows are off or no host owns it. */
  notes(agentId: string): Annotation[] | null;
  canJump(agentId: string): boolean;
  jump(annotation: Annotation): void;
  edit(annotation: Annotation, around: { rect: any; paletteFrom: any }): void;
  remove(annotation: Annotation, around: { rect: any; paletteFrom: any }): void;
}

export interface RowsLayer {
  refresh(): void;
  /** Elements to leave out of mutation watching. */
  elements(): any[];
  dispose(): void;
}

const STYLE = `
:host { all: initial; display: block; }
* { box-sizing: border-box; }
.list {
  direction: var(--pa-dir);
  font-family: var(--pa-font);
  font-size: 12px;
  line-height: 18px;
  color: var(--pa-fg);
  padding: 2px 2px 0;
}
.head { display: flex; align-items: center; gap: 6px; padding: 0 4px; color: var(--pa-muted); font-size: 11px; font-weight: 600; letter-spacing: 0.02em; }
.head .grow { flex: 1; }
.head button { color: var(--pa-muted); }
.rows { max-height: 116px; overflow-y: auto; overscroll-behavior: contain; }
.rows[hidden] { display: none; }
.row { position: relative; display: flex; align-items: center; gap: 6px; min-height: 24px; padding: 2px 4px; border-radius: 6px; cursor: default; }
.row:hover { background: var(--pa-hover); }
.row[data-jump] { cursor: pointer; }
.num { flex: 0 0 auto; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; background: #3b82f6; color: #fff; font: 600 10px/16px system-ui, sans-serif; text-align: center; }
.num.up { background: #16a34a; }
.num.down { background: #dc2626; }
.num.label { background: #7c3aed; }
.emoji { flex: 0 0 auto; }
.text { flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.quote { color: var(--pa-muted); }
.comment { color: var(--pa-fg); }
.comment::before { content: "  "; white-space: pre; }
.extra { flex: 0 0 auto; color: var(--pa-muted); font-size: 11px; }
.actions { display: flex; gap: 1px; opacity: 0; transition: opacity 100ms ease; }
.row:hover .actions, .row:focus-within .actions { opacity: 1; }
button { appearance: none; display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; margin: 0; border: 0; border-radius: 6px; background: transparent; color: var(--pa-muted); cursor: pointer; }
button:hover { background: var(--pa-hover); color: var(--pa-fg); }
button.danger:hover { color: var(--pa-danger); }
@media (prefers-reduced-motion: reduce) { .actions { transition: none; } }
`;

const ICON = {
  edit: '<path d="M12 20h9"/><path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z"/>',
  jump: '<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
} as const;

function svg(paths: string): string {
  return `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

interface Mounted {
  host: any;
  shadow: any;
  signature: string;
  palette: string;
  notes: Annotation[];
}

export function installRows(options: RowsOptions): RowsLayer {
  const style = document.createElement("style");
  style.setAttribute("data-fdx-noter-rows-style", "");
  style.textContent = ROWS_CSS;
  document.head.appendChild(style);

  const mounted = new Map<string, Mounted>();
  const collapsed = new Set<string>();

  const unmount = (agentId: string) => {
    mounted.get(agentId)?.host.remove();
    mounted.delete(agentId);
  };

  const render = (agentId: string, entry: Mounted, notes: Annotation[], jump: boolean) => {
    const closed = collapsed.has(agentId);
    const shadow = entry.shadow;
    shadow.innerHTML = `<style>${STYLE}</style><div class="list"><div class="head"><span class="title"></span><span class="grow"></span><button data-action="toggle"></button></div><div class="rows"></div></div>`;
    shadow.querySelector(".title").textContent = options.t("noter.rows.title", { count: notes.length });
    const toggle = shadow.querySelector('[data-action="toggle"]');
    toggle.innerHTML = svg(closed ? ICON.up : ICON.down);
    toggle.setAttribute("aria-label", options.t(closed ? "noter.rows.expand" : "noter.rows.collapse"));
    toggle.setAttribute("title", options.t(closed ? "noter.rows.expand" : "noter.rows.collapse"));
    const list = shadow.querySelector(".rows");
    list.hidden = closed;
    for (const note of notes) {
      const row = document.createElement("div");
      row.className = "row";
      row.dataset.id = note.id;
      if (jump) {
        row.dataset.jump = "";
        row.setAttribute("title", options.t("list.jump"));
      }
      const num = document.createElement("span");
      const tone = toneOf(note.label);
      num.className = tone ? `num ${tone}` : "num";
      num.textContent = String(note.number);
      row.appendChild(num);
      if (note.label) {
        const emoji = document.createElement("span");
        emoji.className = "emoji";
        emoji.textContent = note.label.emoji;
        emoji.setAttribute("title", note.label.text);
        row.appendChild(emoji);
      }
      const text = document.createElement("span");
      text.className = "text";
      const quote = document.createElement("span");
      quote.className = "quote";
      quote.textContent = `“${oneLine(note.preview ?? plainText(note.quote))}”`;
      text.appendChild(quote);
      const said = note.comment || note.label?.text || "";
      if (said) {
        const comment = document.createElement("span");
        comment.className = "comment";
        comment.textContent = oneLine(said);
        text.appendChild(comment);
      }
      row.appendChild(text);
      if (note.images?.length) {
      const extra = document.createElement("span");
      extra.className = "extra";
      extra.textContent = `🖼 ${note.images.length}`;
      extra.setAttribute("title", note.images.join("\n"));
        row.appendChild(extra);
      }
      const actions = document.createElement("span");
      actions.className = "actions";
      for (const [action, icon, key] of [
        ["edit", ICON.edit, "noter.rows.edit"],
        ...(jump ? ([["jump", ICON.jump, "list.jump"]] as const) : []),
        ["remove", ICON.x, "card.delete"],
      ] as const) {
        const button = document.createElement("button");
        button.dataset.action = action;
        if (action === "remove") button.className = "danger";
        button.innerHTML = svg(icon);
        button.setAttribute("aria-label", options.t(key));
        button.setAttribute("title", options.t(key));
        actions.appendChild(button);
      }
      row.appendChild(actions);
      list.appendChild(row);
    }
  };

  const mount = (agentId: string, root: any, tray: any, editor: any): Mounted => {
    let entry = mounted.get(agentId);
    if (!entry || !root.contains(entry.host)) {
      entry?.host.remove();
      const host = document.createElement("div");
      host.setAttribute(ROWS_HOST_ATTRIBUTE, agentId);
      const shadow = host.attachShadow({ mode: "open" });
      entry = { host, shadow, signature: "", palette: "", notes: [] };
      shadow.addEventListener("click", (event: any) => onClick(agentId, event));
      shadow.addEventListener("mousedown", (event: any) => {
        // Keep the caret where it is in the message box.
        if (elementOf(event.target)?.closest("button, .row")) event.preventDefault();
      });
      mounted.set(agentId, entry);
    }
    if (entry.host.nextSibling !== tray) tray.parentElement.insertBefore(entry.host, tray);
    const palette = paletteFor(editor ?? root);
    const key = palette.map(([name, value]) => `${name}:${value}`).join(";");
    if (entry.palette !== key) {
      entry.palette = key;
      for (const [name, value] of palette) entry.host.style.setProperty(name, value);
    }
    return entry;
  };

  const around = (agentId: string, element: any) => {
    const entry = mounted.get(agentId);
    return { rect: element.getBoundingClientRect(), paletteFrom: composerEditorOf(entry?.host) ?? entry?.host };
  };

  const onClick = (agentId: string, event: any) => {
    const entry = mounted.get(agentId);
    if (!entry) return;
    const target = elementOf(event.target);
    const action = target?.closest("button[data-action]")?.getAttribute("data-action");
    if (action === "toggle") {
      if (collapsed.has(agentId)) collapsed.delete(agentId);
      else collapsed.add(agentId);
      entry.signature = "";
      refresh();
      return;
    }
    const row = target?.closest(".row");
    const note = entry.notes.find((item) => item.id === row?.dataset.id);
    if (!note) return;
    if (action === "edit") options.edit(note, around(agentId, row));
    else if (action === "remove") options.remove(note, around(agentId, row));
    else if (!action && row.hasAttribute("data-jump")) options.jump(note);
  };

  const refresh = () => {
    const seen = new Set<string>();
    for (const { root, agentId, tray, editor } of composerInputs()) {
      const notes = options.notes(agentId);
      if (!tray?.parentElement || !notes?.length) continue;
      seen.add(agentId);
      const entry = mount(agentId, root, tray, editor);
      // Every entry of the tray is a listed note: picker chips and other attachments keep it shown.
      const only = trayEntryCount(tray) === notes.length;
      if (only) entry.host.setAttribute("data-hide-tray", "");
      else entry.host.removeAttribute("data-hide-tray");
      const jump = options.canJump(agentId);
      const signature = JSON.stringify([
        collapsed.has(agentId),
        jump,
        options.t("noter.rows.title", { count: notes.length }),
        notes.map((note) => [note.id, note.number, note.comment, note.label, note.images?.length ?? 0, note.preview]),
      ]);
      entry.notes = notes;
      if (signature === entry.signature) continue;
      entry.signature = signature;
      render(agentId, entry, notes, jump);
    }
    for (const agentId of [...mounted.keys()]) if (!seen.has(agentId)) unmount(agentId);
  };

  return {
    refresh,
    elements: () => [...mounted.values()].map((entry) => entry.host),
    dispose() {
      for (const agentId of [...mounted.keys()]) unmount(agentId);
      style.remove();
    },
  };
}

function oneLine(text: string, max = 120): string {
  const line = text.replace(/\s+/g, " ").trim();
  const chars = Array.from(line);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : line;
}
