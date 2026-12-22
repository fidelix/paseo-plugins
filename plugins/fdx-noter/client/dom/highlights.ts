import { findBestAnchor } from "../anchor";
import { coveredAt, paintsNothing, probePoint, type Box } from "../occlusion-plan";
import { toneOf, type LabelTone } from "../../shared/labels";
import type { Annotation, AnnotationStore } from "../store";
import { CHAT_SCROLL, findReplies, isOverlayLayer, isVisible } from "./host";
import { indexText, rangeAt } from "./text";

/*
 * Highlights and number badges over annotated text.
 *
 * Paseo renders chat rows with React inside a virtualized list, so this layer
 * never edits that DOM. Text is painted with the CSS Custom Highlight API, and
 * badges live in a fixed overlay in a shadow root of their own. When a row is
 * re-rendered or recycled, the annotation's text is found again by content.
 *
 * The overlay sits above the chat (z-index 0..50) and below React Native Web
 * modals (9999), so the lightbox and dialogs cover badges. Popovers in
 * `#overlay-root` have z-index 1: a badge they cover is hidden by hit testing.
 *
 * Observers run only while there is something to draw.
 */

declare const document: any;
declare const window: any;
declare const Highlight: any;
declare const MutationObserver: any;

export interface HighlightOptions {
  /** Called when the user clicks a number badge to edit its comment. */
  onBadgeClick?(id: string): void;
  /** Accessible label and tooltip for a badge in the current app language. */
  badgeLabel?(id: string): string;
}

export interface HighlightLayer {
  /** The shadow-host overlay element that owns all number badges. */
  readonly element: any;
  /** Shows a temporary highlight while the comment card is open. */
  setDraft(range: any | null): void;
  /** Emphasizes the annotation whose comment is currently being edited. */
  setActive(id: string | null): void;
  /** Ignore mutations inside these elements (the plugin's own popups). */
  ignore(element: any): void;
  /** The annotation's text as a live range, if its reply is mounted. */
  rangeFor(annotation: Annotation): any | null;
  /** Briefly emphasizes an annotation, after jumping to it. */
  flash(annotation: Annotation): void;
  dispose(): void;
}

const BADGE = 18;
const REFRESH_EVERY_MS = 1000;

export function installHighlights(
  store: AnnotationStore,
  key: string,
  options: HighlightOptions = {},
): HighlightLayer {
  const name = `fdx-noter-${key}`;
  const draftName = `${name}-draft`;
  const activeName = `${name}-active`;
  const flashName = `${name}-flash`;
  const toneName = (tone: LabelTone) => `${name}-${tone}`;
  const TONES: readonly LabelTone[] = ["up", "down", "label"];
  const supported = typeof Highlight === "function" && Boolean(window.CSS?.highlights);

  const style = document.createElement("style");
  style.setAttribute("data-fdx-noter", key);
  style.textContent = [
    `::highlight(${name}) { background-color: rgba(56, 139, 253, 0.26); }`,
    `::highlight(${activeName}) { background-color: rgba(56, 139, 253, 0.36); }`,
    `::highlight(${flashName}) { background-color: rgba(56, 139, 253, 0.55); }`,
    `::highlight(${toneName("up")}) { background-color: rgba(34, 197, 94, 0.24); }`,
    `::highlight(${toneName("down")}) { background-color: rgba(239, 68, 68, 0.22); }`,
    `::highlight(${toneName("label")}) { background-color: rgba(139, 92, 246, 0.24); }`,
  ].join("\n");
  document.head.appendChild(style);

  // The field takes focus and the browser drops the selection, so the draft repaints it as the page's own selection.
  const draftStyle = document.createElement("style");
  draftStyle.setAttribute("data-fdx-noter", `${key}-draft`);
  document.head.appendChild(draftStyle);
  const paintDraftLike = (range: any) => {
    const node = range.startContainer;
    const element = node.nodeType === 1 ? node : node.parentElement;
    const pseudo = element ? window.getComputedStyle(element, "::selection") : null;
    const background = pseudo?.backgroundColor;
    const look = background && background !== "transparent" && background !== "rgba(0, 0, 0, 0)"
      ? `background-color: ${background}; color: ${pseudo.color};`
      : "background-color: Highlight; color: HighlightText;";
    const rule = `::highlight(${draftName}) { ${look} }`;
    if (draftStyle.textContent !== rule) draftStyle.textContent = rule;
  };

  const overlay = document.createElement("div");
  overlay.setAttribute("data-fdx-noter-overlay", key);
  for (const [property, value] of [
    ["position", "fixed"],
    ["inset", "0"],
    ["pointer-events", "none"],
    ["z-index", "60"],
    ["margin", "0"],
    ["padding", "0"],
  ] as const) {
    overlay.style.setProperty(property, value, "important");
  }
  const shadow = overlay.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>
:host { all: initial; }
.badge {
  all: unset;
  position: fixed;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: ${BADGE}px;
  height: ${BADGE}px;
  padding: 0 4px;
  border-radius: ${BADGE / 2}px;
  border: 2px solid #fff;
  background: #3b82f6;
  color: #fff;
  font: 600 10px/14px system-ui, -apple-system, sans-serif;
  text-align: center;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.25);
  pointer-events: auto;
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  transform-origin: center;
  transition: transform 120ms ease, background-color 120ms ease, box-shadow 120ms ease;
}
.badge:hover {
  background: #2563eb;
  transform: scale(1.12);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
}
.badge.active {
  background: #2563eb;
  transform: scale(1.08);
  box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.35), 0 1px 3px rgba(0, 0, 0, 0.25);
}
.badge.up { background: #16a34a; }
.badge.down { background: #dc2626; }
.badge.label { background: #7c3aed; }
.badge[hidden] { display: none; }
:host([data-dragging]) .badge { pointer-events: none; }
@media (prefers-reduced-motion: reduce) {
  .badge { transition: none; }
  .badge:hover, .badge.active { transform: none; }
}
</style>`;
  document.body.appendChild(overlay);

  const ignored = new Set<any>([overlay]);
  const ranges = new Map<string, any>();
  const badges = new Map<string, any>();
  let draft: any | null = null;
  let activeId: string | null = null;
  let flashTimer = 0;
  let flashedLive = false;
  let flashedId: string | null = null;
  let frame = 0;
  let observer: any | null = null;
  let timer = 0;

  const ownMutation = (record: any) => {
    for (const element of ignored) if (element.contains(record.target)) return true;
    return false;
  };

  const own = (element: any) => {
    for (const layer of ignored) if (layer === element || layer.contains(element)) return true;
    return false;
  };

  /** A full-window popover backdrop or wrapper: catches clicks, shows nothing. */
  const passThrough = (element: any) => {
    const replaced = element.namespaceURI !== XHTML || REPLACED.has(element.tagName);
    const ownText = Array.from(element.childNodes as any[]).some((node) => node.nodeType === 3 && node.data.trim() !== "");
    return paintsNothing(window.getComputedStyle(element), ownText, replaced);
  };

  /** Whether a popover, dialog, lightbox or drawer covers the badge at (x, y). */
  const covered = (scroller: any, x: number, y: number, bounds: Box) => {
    if (typeof document.elementsFromPoint !== "function") return false;
    const point = probePoint(x, y, BADGE, bounds);
    const stack = Array.from(document.elementsFromPoint(point.x, point.y) as any[]);
    return coveredAt(stack, {
      own,
      inChat: (element) => scroller.contains(element),
      behindChat: (element) => element.contains(scroller),
      passThrough,
    });
  };

  /** A cached range is good while its nodes are mounted and it reads the same text. */
  const stillValid = (annotation: Annotation, range: any) =>
    range.startContainer.isConnected &&
    range.endContainer.isConnected &&
    String(range.toString()) === annotation.rangeText;

  const locate = (annotation: Annotation): any | null => {
    const cached = ranges.get(annotation.id);
    if (cached && stillValid(annotation, cached)) return cached;
    ranges.delete(annotation.id);
    // A plugin may split one reply into several bodies: the strictest match wins.
    const indexes = findReplies(annotation.messageId, annotation.agentId).map((reply) => indexText(reply.root));
    const match = findBestAnchor(indexes.map((index) => index.text), annotation.anchor);
    if (!match) return null;
    const range = rangeAt(indexes[match.index]!, match.offset, match.offset + annotation.anchor.anchorText.length);
    // A bare match may be a stand-in while the body it came from is unmounted:
    // leave it uncached so a stricter match takes over once that body is back.
    if (range && match.tier < 3) ranges.set(annotation.id, range);
    return range;
  };

  /** Writes a badge only when what it shows changed. */
  const showBadge = (id: string, text: string, position: { x: number; y: number } | null, tone: LabelTone | null) => {
    let badge = badges.get(id);
    if (!badge) {
      badge = document.createElement("button");
      badge.type = "button";
      badge.tabIndex = -1;
      badge.className = "badge";
      badge.dataset.id = id;
      shadow.appendChild(badge);
      badges.set(id, badge);
    }
    badge.classList.toggle("active", id === activeId);
    for (const name of TONES) badge.classList.toggle(name, tone === name);
    const label = options.badgeLabel?.(id) ?? "";
    if (badge.dataset.label !== label) {
      badge.dataset.label = label;
      if (label) {
        badge.setAttribute("title", label);
        badge.setAttribute("aria-label", label);
      } else {
        badge.removeAttribute("title");
        badge.removeAttribute("aria-label");
      }
    }
    const key = position ? `${text}|${position.x}|${position.y}` : `${text}|hidden`;
    if (badge.dataset.key === key) return;
    badge.dataset.key = key;
    badge.textContent = text;
    badge.hidden = position === null;
    if (position) {
      badge.style.left = `${position.x}px`;
      badge.style.top = `${position.y}px`;
    }
  };

  /** Where a badge goes: just past the end of the text, inside its chat's viewport. */
  const badgePosition = (range: any, taken: Set<string>): { x: number; y: number } | null => {
    const rect = lastRect(range);
    const end = elementFrom(range.endContainer);
    const scroller = elementFrom(range.startContainer)?.closest(CHAT_SCROLL);
    if (!rect || !end || !scroller || !isVisible(scroller)) return null;
    const bounds = scroller.getBoundingClientRect();
    const rtl = window.getComputedStyle(end).direction === "rtl";
    let x = Math.round(rtl ? rect.left - BADGE + 4 : rect.right - 4);
    const y = Math.round(rect.top + (rect.height - BADGE) / 2 + 3);
    // Two annotations ending at the same spot: set the later badge beside the first.
    while (taken.has(`${x}|${y}`)) x += rtl ? -(BADGE + 2) : BADGE + 2;
    if (y < bounds.top || y + BADGE > bounds.bottom || x < bounds.left - BADGE || x > bounds.right) return null;
    if (covered(scroller, x, y, bounds)) return null;
    taken.add(`${x}|${y}`);
    return { x, y };
  };

  const refresh = () => {
    frame = 0;
    const annotations = store.list();
    const live = new Set(annotations.map((item) => item.id));
    if (flashedLive && flashedId && !live.has(flashedId) && supported) {
      // The chip was removed mid-flash.
      window.CSS.highlights.delete(flashName);
      window.clearTimeout(flashTimer);
      flashedId = null;
    }
    if (activeId && !live.has(activeId)) activeId = null;
    for (const [id, badge] of badges) {
      if (live.has(id)) continue;
      badge.remove();
      badges.delete(id);
      ranges.delete(id);
    }
    const painted: any[] = [];
    const toned: Record<LabelTone, any[]> = { up: [], down: [], label: [] };
    let activeRange: any | null = null;
    const taken = new Set<string>();
    for (const annotation of annotations) {
      let position: { x: number; y: number } | null = null;
      try {
        const range = locate(annotation);
        if (range) {
          const tone = toneOf(annotation.label);
          (tone ? toned[tone] : painted).push(range);
          if (annotation.id === activeId) activeRange = range;
          position = badgePosition(range, taken);
        }
      } catch {
        // A row torn down mid-measure: skip it this frame.
      }
      showBadge(annotation.id, String(annotation.number), position, toneOf(annotation.label));
    }
    if (supported) {
      if (painted.length) window.CSS.highlights.set(name, new Highlight(...painted));
      else window.CSS.highlights.delete(name);
      for (const tone of TONES) {
        if (toned[tone].length) window.CSS.highlights.set(toneName(tone), new Highlight(...toned[tone]));
        else window.CSS.highlights.delete(toneName(tone));
      }
      if (activeRange) window.CSS.highlights.set(activeName, new Highlight(activeRange));
      else window.CSS.highlights.delete(activeName);
      const draftLive = draft && draft.startContainer.isConnected && draft.endContainer.isConnected;
      if (draftLive) window.CSS.highlights.set(draftName, new Highlight(draft));
      else window.CSS.highlights.delete(draftName);
    }
    updateWatching();
  };

  const schedule = () => {
    if (frame === 0) frame = window.requestAnimationFrame(refresh);
  };

  // Prevent badge presses from clearing text selection or moving focus into the shadow root.
  const onShadowMouseDown = (event: any) => {
    if (elementFrom(event.target)?.closest?.(".badge")) event.preventDefault();
  };
  const onShadowClick = (event: any) => {
    const target = elementFrom(event.target)?.closest?.(".badge");
    const id: string | undefined = target?.dataset?.id;
    if (!id) return;
    event.stopPropagation();
    options.onBadgeClick?.(id);
  };
  shadow.addEventListener("mousedown", onShadowMouseDown);
  shadow.addEventListener("click", onShadowClick);

  // While dragging a selection across chat text, let the pointer pass through badges.
  const clearDragging = () => {
    overlay.removeAttribute("data-dragging");
  };
  const onDocPointerDown = (event: any) => {
    if (event.target !== overlay && store.size > 0) overlay.setAttribute("data-dragging", "");
  };

  /**
   * Text and rows anywhere count. Attributes: style inside a chat (the list
   * moves rows by style), and style or class on a layer over the chat (a
   * popover or modal shown, hidden or moved); the rest of the app is ignored.
   */
  const relevant = (record: any) => {
    if (ownMutation(record)) return false;
    if (record.type !== "attributes") return true;
    const element = elementFrom(record.target);
    if (!element) return false;
    if (element.closest(CHAT_SCROLL)) return record.attributeName === "style";
    return isOverlayLayer(element);
  };
  const onMutations = (records: any[]) => {
    if (records.some(relevant)) schedule();
  };

  const watching = () => observer !== null;
  const updateWatching = () => {
    const needed = store.size > 0 || draft !== null;
    if (needed && !watching()) {
      observer = new MutationObserver(onMutations);
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["style", "class"],
      });
      document.addEventListener("pointerdown", onDocPointerDown, true);
      window.addEventListener("pointerup", clearDragging, true);
      window.addEventListener("pointercancel", clearDragging, true);
      window.addEventListener("blur", clearDragging);
      window.addEventListener("scroll", schedule, true);
      window.addEventListener("resize", schedule);
      timer = window.setInterval(schedule, REFRESH_EVERY_MS);
    } else if (!needed && watching()) {
      observer.disconnect();
      observer = null;
      clearDragging();
      document.removeEventListener("pointerdown", onDocPointerDown, true);
      window.removeEventListener("pointerup", clearDragging, true);
      window.removeEventListener("pointercancel", clearDragging, true);
      window.removeEventListener("blur", clearDragging);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      window.clearInterval(timer);
    }
  };

  const unsubscribe = store.subscribe(schedule);
  schedule();

  return {
    element: overlay,
    setDraft(range) {
      draft = range ? range.cloneRange() : null;
      if (draft) paintDraftLike(draft);
      schedule();
    },
    setActive(id) {
      if (activeId === id) return;
      activeId = id;
      schedule();
    },
    ignore(element) {
      ignored.add(element);
    },
    rangeFor(annotation) {
      try {
        return locate(annotation);
      } catch {
        return null;
      }
    },
    flash(annotation) {
      if (!supported) return;
      let range: any | null = null;
      try {
        range = locate(annotation);
      } catch {
        range = null;
      }
      if (!range) return;
      window.CSS.highlights.set(flashName, new Highlight(range));
      flashedId = annotation.id;
      flashedLive = !!store.get(annotation.id);
      window.clearTimeout(flashTimer);
      flashTimer = window.setTimeout(() => {
        window.CSS.highlights.delete(flashName);
        flashedId = null;
      }, 1200);
    },
    dispose() {
      unsubscribe();
      if (frame) window.cancelAnimationFrame(frame);
      if (observer) observer.disconnect();
      shadow.removeEventListener("mousedown", onShadowMouseDown);
      shadow.removeEventListener("click", onShadowClick);
      document.removeEventListener("pointerdown", onDocPointerDown, true);
      window.removeEventListener("pointerup", clearDragging, true);
      window.removeEventListener("pointercancel", clearDragging, true);
      window.removeEventListener("blur", clearDragging);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      window.clearInterval(timer);
      window.clearTimeout(flashTimer);
      if (supported) {
        window.CSS.highlights.delete(name);
        window.CSS.highlights.delete(draftName);
        window.CSS.highlights.delete(activeName);
        window.CSS.highlights.delete(flashName);
        for (const tone of TONES) window.CSS.highlights.delete(toneName(tone));
      }
      overlay.remove();
      style.remove();
      draftStyle.remove();
    },
  };
}

const XHTML = "http://www.w3.org/1999/xhtml";
/** Elements that paint content of their own whatever their box style. */
const REPLACED = new Set(["IMG", "PICTURE", "VIDEO", "CANVAS", "IFRAME", "EMBED", "OBJECT", "INPUT", "TEXTAREA", "SELECT"]);

function elementFrom(node: any): any {
  return node?.nodeType === 1 ? node : node?.parentElement;
}

/** The last non-empty line box of a range. */
function lastRect(range: any): any | null {
  const rects = Array.from(range.getClientRects()) as any[];
  for (let index = rects.length - 1; index >= 0; index -= 1) {
    const rect = rects[index];
    if (rect.width > 0 && rect.height > 0) return rect;
  }
  return null;
}
