import { paletteFor } from "./host";

/*
 * A short-lived floating notice with one action, used for Undo after deleting
 * an annotation. Shadow root on `document.body`; text through `textContent`.
 * Hovering it holds the timer, so the action is not lost while reaching for it.
 * A 2px bar along the bottom shrinks with the time left and holds with it.
 */

declare const document: any;
declare const window: any;

export interface ToastRequest {
  text: string;
  actionLabel: string;
  onAction(): void;
  /** Where the toast appears: centred over this rectangle, inside the window. */
  around: { left: number; top: number; width: number; height: number };
  /** An element whose colors the toast takes. */
  paletteFrom: any;
}

export interface ToastLayer {
  element: any;
  show(request: ToastRequest): void;
  hide(): void;
  dispose(): void;
}

const SHOW_MS = 5_000;
/** Time left after the pointer leaves a held toast. */
const AFTER_HOVER_MS = 2_000;
const EDGE = 8;

const STYLE = `
:host { all: initial; }
* { box-sizing: border-box; }
.toast {
  direction: var(--pa-dir);
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding-block: 5px;
  padding-inline: 14px 5px;
  font-family: var(--pa-font);
  font-size: 13px;
  line-height: 18px;
  color: var(--pa-fg);
  background: var(--pa-bg);
  border: 1px solid var(--pa-border);
  border-radius: 22px;
  box-shadow: var(--pa-shadow);
  white-space: nowrap;
  user-select: none;
  -webkit-user-select: none;
  position: relative;
  overflow: hidden;
  animation: in 140ms ease-out;
}
.timer {
  position: absolute;
  inset-inline: 0;
  bottom: 0;
  height: 2px;
  background: var(--pa-muted);
  opacity: 0.55;
  transform-origin: left center;
  pointer-events: none;
}
.toast[data-dir="rtl"] .timer { transform-origin: right center; }
button {
  appearance: none;
  margin: 0;
  padding: 5px 12px;
  border: 0;
  border-radius: 16px;
  background: var(--pa-hover);
  color: inherit;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
button:hover { background: var(--pa-border); }
@keyframes in { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) {
  .toast { animation: none; }
  .timer { display: none; }
}
`;

export function installToast(): ToastLayer {
  const host = document.createElement("div");
  host.setAttribute("data-fdx-noter-toast", "");
  for (const [property, value] of [
    ["position", "fixed"],
    ["top", "0"],
    ["left", "0"],
    ["z-index", "5050"],
    ["display", "none"],
    ["margin", "0"],
    ["padding", "0"],
  ] as const) {
    host.style.setProperty(property, value, "important");
  }
  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>${STYLE}</style>
<div class="toast" role="status" aria-live="polite"><span class="text"></span><button type="button" tabindex="-1"></button><span class="timer" aria-hidden="true"></span></div>`;
  const toast = shadow.querySelector(".toast");
  const text = shadow.querySelector(".text");
  const button = shadow.querySelector("button");
  const bar = shadow.querySelector(".timer");
  document.body.appendChild(host);

  let action: (() => void) | null = null;
  let timer = 0;
  let countdown: any | null = null;
  /** Where the running bar animation started, 1 = full. */
  let countdownFrom = 1;

  const stopBar = () => {
    countdown?.cancel();
    countdown = null;
  };

  /** Shrinks the bar from `from` (1 = full) to empty in `ms`, linearly. */
  const runBar = (from: number, ms: number) => {
    stopBar();
    countdownFrom = from;
    if (typeof bar.animate !== "function" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    countdown = bar.animate([{ transform: `scaleX(${from})` }, { transform: "scaleX(0)" }], {
      duration: ms,
      easing: "linear",
      fill: "forwards",
    });
  };

  /** How full the bar is now, 0..1. */
  const barLeft = (): number => {
    const progress = countdown?.effect?.getComputedTiming?.().progress;
    if (typeof progress !== "number") return countdownFrom;
    return Math.max(0, Math.min(1, countdownFrom * (1 - progress)));
  };

  const hide = () => {
    window.clearTimeout(timer);
    timer = 0;
    action = null;
    stopBar();
    host.style.setProperty("display", "none", "important");
  };

  const arm = (ms: number) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(hide, ms);
  };

  const onClick = () => {
    const run = action;
    hide();
    run?.();
  };
  // Keep focus and the page selection where they are.
  const onMouseDown = (event: any) => event.preventDefault();
  const onEnter = () => {
    if (!action) return;
    window.clearTimeout(timer);
    countdown?.pause();
  };
  const onLeave = () => {
    if (!action) return;
    arm(AFTER_HOVER_MS);
    runBar(barLeft(), AFTER_HOVER_MS);
  };
  button.addEventListener("click", onClick);
  toast.addEventListener("mousedown", onMouseDown);
  toast.addEventListener("pointerenter", onEnter);
  toast.addEventListener("pointerleave", onLeave);

  return {
    element: host,
    show(request) {
      for (const [name, value] of paletteFor(request.paletteFrom)) {
        host.style.setProperty(name, value);
        if (name === "--pa-dir") toast.setAttribute("data-dir", value);
      }
      text.textContent = request.text;
      button.textContent = request.actionLabel;
      action = request.onAction;
      host.style.setProperty("display", "block", "important");
      const width = toast.offsetWidth;
      const height = toast.offsetHeight;
      const { around } = request;
      const left = clamp(around.left + around.width / 2 - width / 2, EDGE, window.innerWidth - width - EDGE);
      const top = clamp(around.top + around.height / 2 - height / 2, EDGE, window.innerHeight - height - EDGE);
      host.style.setProperty("left", `${Math.round(left)}px`, "important");
      host.style.setProperty("top", `${Math.round(top)}px`, "important");
      arm(SHOW_MS);
      runBar(1, SHOW_MS);
    },
    hide,
    dispose() {
      hide();
      button.removeEventListener("click", onClick);
      toast.removeEventListener("mousedown", onMouseDown);
      toast.removeEventListener("pointerenter", onEnter);
      toast.removeEventListener("pointerleave", onLeave);
      host.remove();
    },
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}
