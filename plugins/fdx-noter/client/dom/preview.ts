import type { PreviewData } from "../preview-plan";
import { elementOf, paletteAnchorOf, paletteFor } from "./host";

/*
 * The hover preview of quote chips and sent quote cards: the whole passage,
 * and its comment, where the chip shows only 40 characters.
 *
 * It opens after a short rest on a target and moves straight to the next
 * target while open (a tooltip group). The pointer can enter the card to scroll
 * a long passage or select and copy it. A press, a key, a scroll, or the
 * chip's X closes it at once. The card lives in its own shadow root on
 * `document.body`; every text goes in through `textContent`.
 */

declare const document: any;
declare const window: any;

export interface PreviewTarget {
  /** The chip or card the preview belongs to. */
  anchor: any;
  data: PreviewData;
}

export interface PreviewOptions {
  /** The chip or sent card under `node`, with what to show. Null for anything else. */
  resolve(node: any): PreviewTarget | null;
  /** True over a chip's X, which must stay clear. */
  isRemoveButton(node: any): boolean;
  /** True while the comment card is open: no preview over it. */
  blocked(): boolean;
}

export interface PreviewLayer {
  element: any;
  hide(): void;
  dispose(): void;
}

const OPEN_DELAY_MS = 380;
const CLOSE_GRACE_MS = 190;
/** Right after a preview closes, the next target opens at once, like a tooltip group. */
const WARM_MS = 300;
const GAP = 12;
const EDGE = 8;

const COMMENT_ICON =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>';

const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; }
.card {
  direction: var(--pa-dir);
  display: flex;
  flex-direction: column;
  width: min(440px, calc(100vw - 16px));
  padding: 10px 0 12px;
  font-family: var(--pa-font);
  font-size: 13px;
  line-height: 19px;
  color: var(--pa-fg);
  background: var(--pa-bg);
  border: 1px solid var(--pa-border);
  border-radius: 12px;
  box-shadow: var(--pa-shadow);
  user-select: text;
  -webkit-user-select: text;
  cursor: auto;
}
.head { display: flex; align-items: baseline; gap: 8px; min-width: 0; padding: 0 14px 8px; font-size: 12px; line-height: 16px; color: var(--pa-muted); }
.label { flex: 0 0 auto; font-weight: 600; color: var(--pa-fg); }
.quote {
  margin: 0 14px;
  padding-inline-start: 10px;
  border-inline-start: 2px solid #3b82f6;
  max-height: 240px;
  overflow-y: auto;
  overscroll-behavior: contain;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.quote.code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 18px;
  white-space: pre;
  overflow-x: auto;
}
.comment {
  display: flex;
  gap: 8px;
  margin: 10px 14px 0;
  padding-top: 10px;
  border-top: 1px solid var(--pa-border);
}
.comment[hidden] { display: none; }
.comment svg { flex: 0 0 auto; margin-top: 3px; color: var(--pa-muted); }
.comment-text { min-width: 0; max-height: 120px; overflow-y: auto; overscroll-behavior: contain; white-space: pre-wrap; overflow-wrap: anywhere; }
`;

export function installPreview(options: PreviewOptions): PreviewLayer {
  const host = document.createElement("div");
  host.setAttribute("data-fdx-noter-preview", "");
  for (const [property, value] of [
    ["position", "fixed"],
    ["top", "0"],
    ["left", "0"],
    ["z-index", "5100"],
    ["display", "none"],
    ["margin", "0"],
    ["padding", "0"],
  ] as const) {
    host.style.setProperty(property, value, "important");
  }
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>${STYLE}</style>
<div class="card" role="tooltip">
  <div class="head"><span class="label"></span></div>
  <div class="quote"></div>
  <div class="comment" hidden>${COMMENT_ICON}<div class="comment-text"></div></div>
</div>`;
  const card = shadow.querySelector(".card");
  const label = shadow.querySelector(".label");
  const quote = shadow.querySelector(".quote");
  const comment = shadow.querySelector(".comment");
  const commentText = shadow.querySelector(".comment-text");
  document.body.appendChild(host);

  let shown: any | null = null;
  let pending: any | null = null;
  /** The target a press closed the preview over; it stays closed until the pointer leaves it. */
  let suppressed: any | null = null;
  let openTimer = 0;
  let closeTimer = 0;
  let closedAt = -Infinity;
  let pressedInside = false;

  const clearTimers = () => {
    window.clearTimeout(openTimer);
    window.clearTimeout(closeTimer);
    openTimer = 0;
    closeTimer = 0;
  };

  const hide = () => {
    clearTimers();
    pending = null;
    if (!shown) return;
    shown = null;
    closedAt = Date.now();
    host.style.setProperty("display", "none", "important");
  };

  const place = (anchor: any) => {
    const rect = anchor.getBoundingClientRect();
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const rtl = window.getComputedStyle(anchor).direction === "rtl";
    const start = rtl ? rect.right - width : rect.left;
    const left = clamp(start, EDGE, window.innerWidth - width - EDGE);
    const above = rect.top - height - GAP;
    const below = rect.bottom + GAP;
    const top = above >= EDGE || below + height > window.innerHeight - EDGE ? above : below;
    host.style.setProperty("left", `${Math.round(left)}px`, "important");
    host.style.setProperty("top", `${Math.round(clamp(top, EDGE, window.innerHeight - height - EDGE))}px`, "important");
  };

  const show = (target: PreviewTarget) => {
    clearTimers();
    pending = null;
    if (!target.anchor.isConnected || options.blocked()) return;
    const { data } = target;
    for (const [name, value] of paletteFor(paletteAnchorOf(target.anchor))) host.style.setProperty(name, value);
    label.textContent = data.label;
    quote.textContent = data.quote;
    quote.classList.toggle("code", data.code);
    quote.scrollTop = 0;
    commentText.textContent = data.comment;
    comment.hidden = !data.comment;
    host.style.setProperty("display", "block", "important");
    shown = target.anchor;
    place(target.anchor);
  };

  const scheduleClose = () => {
    window.clearTimeout(openTimer);
    openTimer = 0;
    pending = null;
    if (!shown || closeTimer || pressedInside) return;
    closeTimer = window.setTimeout(hide, CLOSE_GRACE_MS);
  };

  const consider = (node: any, immediate: boolean) => {
    if (node === host || host.contains(node)) {
      // Into the card: keep it.
      window.clearTimeout(closeTimer);
      closeTimer = 0;
      return;
    }
    if (options.isRemoveButton(node)) {
      suppressed = null;
      hide();
      return;
    }
    const target = options.resolve(node);
    if (!target) {
      suppressed = null;
      scheduleClose();
      return;
    }
    if (target.anchor === suppressed) return;
    suppressed = null;
    if (target.anchor === shown) {
      window.clearTimeout(closeTimer);
      closeTimer = 0;
      return;
    }
    if (target.anchor === pending) return;
    if (options.blocked()) return;
    // Open already, or just closed: move to the new target without waiting.
    if (shown || immediate || Date.now() - closedAt < WARM_MS) {
      show(target);
      return;
    }
    window.clearTimeout(openTimer);
    pending = target.anchor;
    const anchor = target.anchor;
    openTimer = window.setTimeout(() => {
      openTimer = 0;
      pending = null;
      // Re-read: the store may have changed while waiting.
      const latest = options.resolve(anchor);
      if (latest && latest.anchor === anchor) show(latest);
    }, OPEN_DELAY_MS);
  };

  const onPointerOver = (event: any) => {
    if (event.pointerType === "touch") return;
    consider(event.target, false);
  };
  const onPointerOut = (event: any) => {
    // Leaving the window.
    if (!event.relatedTarget) scheduleClose();
  };
  const onPointerDown = (event: any) => {
    if (event.target === host || host.contains(event.target)) {
      pressedInside = true;
      return;
    }
    const target = options.resolve(event.target);
    suppressed = target ? target.anchor : null;
    hide();
  };
  const onPointerUp = () => {
    pressedInside = false;
  };
  const onKeyDown = (event: any) => {
    if (!shown && !pending) return;
    // Modifiers alone, and copy from the card, keep it open.
    if (["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
    if ((event.metaKey || event.ctrlKey) && String(event.key).toLowerCase() === "c") return;
    hide();
  };
  const onFocusIn = (event: any) => {
    const target = elementOf(event.target);
    // Keyboard focus only; a click focuses the chip too, and closes the preview.
    if (!target?.matches?.(":focus-visible")) return;
    const resolved = options.resolve(target);
    if (resolved) consider(target, false);
  };
  const onFocusOut = (event: any) => {
    if (!shown) return;
    const next = event.relatedTarget;
    if (next && (next === host || host.contains(next))) return;
    if (next && options.resolve(next)?.anchor === shown) return;
    scheduleClose();
  };
  const onScroll = (event: any) => {
    if (event.target === host || host.contains(event.target)) return;
    if (shown || pending) hide();
  };
  const onResize = () => hide();

  document.addEventListener("pointerover", onPointerOver, true);
  document.addEventListener("pointerout", onPointerOut, true);
  document.addEventListener("pointerdown", onPointerDown, true);
  window.addEventListener("pointerup", onPointerUp, true);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("focusin", onFocusIn, true);
  document.addEventListener("focusout", onFocusOut, true);
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", onResize);

  return {
    element: host,
    hide,
    dispose() {
      clearTimers();
      document.removeEventListener("pointerover", onPointerOver, true);
      document.removeEventListener("pointerout", onPointerOut, true);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      host.remove();
    },
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}
