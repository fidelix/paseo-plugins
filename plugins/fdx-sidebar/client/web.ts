import type { PluginTheme } from "@getpaseo/plugin";
import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import { Linking, Platform, type View, type ViewStyle } from "react-native";

const media = globalThis as { matchMedia?(query: string): { matches: boolean } };
export const HAS_HOVER = Platform.OS === "web" && (media.matchMedia?.("(hover: hover)").matches ?? true);

// This plugin typechecks without the DOM library. Declare only what this module uses.
interface DomElement {
  parentElement: DomElement | null;
}
declare const window: {
  open(url: string, target: string, features: string): unknown;
  getComputedStyle(element: DomElement): { backgroundColor: string; fontFamily: string };
  addEventListener(type: "click" | "popstate", listener: (event: DomEvent) => void, capture: boolean): void;
  addEventListener(type: "keydown" | "keyup", listener: (event: DomKeyEvent) => void, capture: boolean): void;
  addEventListener(type: "blur", listener: () => void, capture: boolean): void;
  removeEventListener(type: "click", listener: (event: DomEvent) => void, capture: boolean): void;
  removeEventListener(type: "keydown", listener: (event: DomKeyEvent) => void, capture: boolean): void;
  addEventListener(type: DragEventType, listener: (event: DomDragEvent) => void, capture: boolean): void;
  removeEventListener(type: DragEventType, listener: (event: DomDragEvent) => void, capture: boolean): void;
  dispatchEvent(event: unknown): boolean;
  innerHeight: number;
  innerWidth: number;
  history: { pushState(state: unknown, title: string, url: string): void };
};
declare const PopStateEvent: new (type: string, init: { state: unknown }) => unknown;
declare const navigator: { platform?: string; userAgent: string };
interface DomEvent {
  stopPropagation(): void;
  preventDefault(): void;
}
type DragEventType = "pointermove" | "pointerup" | "pointercancel";
interface DomDragEvent extends DomEvent {
  clientX: number;
  clientY: number;
  button: number;
  pointerType: string;
}
interface DomKeyEvent extends DomEvent {
  key: string;
  code?: string;
  defaultPrevented: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}
interface DomNode extends DomElement {
  type: string;
  value: string;
  textContent: string | null;
  title: string;
  style: Record<string, string>;
  offsetHeight: number;
  isConnected: boolean;
  addEventListener(type: string, listener: (event: DomEvent) => void): void;
  removeEventListener(type: string, listener: (event: DomEvent) => void): void;
  appendChild(node: DomNode): void;
  replaceChild(next: DomNode, current: DomNode): void;
  replaceChildren(): void;
  setAttribute(name: string, value: string): void;
  click(): void;
  remove(): void;
  getBoundingClientRect(): { top: number; right: number; bottom: number; left: number };
}
interface DomPointerEvent {
  clientX: number;
  clientY: number;
}
declare const document: {
  createElement(tag: string): DomNode;
  createElementNS(namespace: string, tag: string): DomNode;
  body: { appendChild(node: DomNode): void; style: Record<string, string> };
  addEventListener(type: "pointermove", listener: (event: DomPointerEvent) => void, options: { passive: boolean }): void;
  removeEventListener(type: "pointermove", listener: (event: DomPointerEvent) => void): void;
  documentElement: { addEventListener(type: "pointerleave", listener: () => void): void; removeEventListener(type: "pointerleave", listener: () => void): void };
};

export const IS_WEB = Platform.OS === "web";

/** Whether `openSystemColorPicker` can open the operating system's color dialog. */
export const CAN_PICK_SYSTEM_COLOR = IS_WEB;

let colorInput: DomNode | null = null;

/**
 * Web and desktop: opens the system color dialog through a hidden color input, calling `onPick` with `#rrggbb`
 * as the color changes. Browsers report no cancel, so the previous input is cleaned up on the next open.
 */
export function openSystemColorPicker(initial: string, onPick: (hex: string) => void): void {
  if (!IS_WEB) return;
  colorInput?.remove();
  const input = document.createElement("input");
  colorInput = input;
  input.type = "color";
  input.value = initial;
  Object.assign(input.style, { position: "fixed", left: "0", top: "0", width: "0", height: "0", opacity: "0", border: "0" });
  input.addEventListener("input", () => onPick(input.value));
  input.addEventListener("change", () => {
    onPick(input.value);
    input.remove();
    if (colorInput === input) colorInput = null;
  });
  document.body.appendChild(input);
  input.click();
}

export async function openExternal(url: string): Promise<void> {
  if (IS_WEB) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await Linking.openURL(url);
}

/**
 * Web: the browser still fires `click` on the heading after a mouse drag ends, which react-native-web turns into
 * a press (toggling the dropped group or project, or opening the dropped workspace). Swallow that one click.
 */
export function swallowNextClick(): void {
  if (!IS_WEB) return;
  const swallow = (event: DomEvent) => {
    event.stopPropagation();
    event.preventDefault();
    remove();
  };
  const remove = () => {
    window.removeEventListener("click", swallow, true);
    clearTimeout(timer);
  };
  window.addEventListener("click", swallow, true);
  // No click follows when the pointer is released outside the window.
  const timer = setTimeout(remove, 100);
}

/**
 * Web: a mouse or pen press on `node` that travels past `threshold` reports a drag, wherever the pointer then is.
 * React Native Web only offers a move to responders under the pointer, so a quick drag that leaves a short heading
 * on its first move never reached the heading's PanResponder. `press` is true from press to release. Touch is left to
 * the PanResponder. Returns cleanup.
 */
export function watchMouseDrag(
  node: unknown,
  threshold: number,
  handlers: {
    press(active: boolean): void;
    start(clientY: number, clientX: number): void;
    move(dx: number, dy: number): void;
    end(commit: boolean): void;
  },
): () => void {
  if (!IS_WEB || !isElement(node)) return () => {};
  const onDown = (down: DomEvent) => {
    const { button, pointerType, clientX, clientY } = down as DomDragEvent;
    if (button !== 0 || pointerType === "touch") return;
    let started = false;
    const move = (event: DomDragEvent) => {
      const dx = event.clientX - clientX;
      const dy = event.clientY - clientY;
      if (!started) {
        if (Math.abs(dx) <= threshold && Math.abs(dy) <= threshold) return;
        started = true;
        handlers.start(clientY, clientX);
      }
      event.preventDefault();
      handlers.move(dx, dy);
    };
    const finish = (commit: boolean) => () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", cancel, true);
      handlers.press(false);
      if (started) handlers.end(commit);
    };
    const release = finish(true);
    const cancel = finish(false);
    handlers.press(true);
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", cancel, true);
  };
  node.addEventListener("pointerdown", onDown);
  return () => node.removeEventListener("pointerdown", onDown);
}

const isTransparent = (color: string) => color === "" || color === "transparent" || /^rgba\(.*,\s*0\)$/.test(color);

/**
 * Web: the first opaque background behind `ref` (the host's sidebar surface, which the plugin theme does not
 * expose), so stuck headings cover the rows scrolling under them. Native and unmeasured: `surface0`.
 */
export function useSurfaceBehind(ref: RefObject<View | null>, theme: PluginTheme): string {
  const [color, setColor] = useState(theme.colors.surface0);
  useEffect(() => {
    if (!IS_WEB) return;
    let element = ref.current as unknown as DomElement | null;
    while (element) {
      const background = window.getComputedStyle(element).backgroundColor;
      if (!isTransparent(background)) {
        setColor(background);
        return;
      }
      element = element.parentElement;
    }
    setColor(theme.colors.surface0);
  }, [ref, theme]);
  return color;
}

/**
 * Sticky heading style: pinned at `top` of the scroll view while its block scrolls (CSS sticky).
 * Web and desktop only; React Native's ScrollView cannot pin nested headings, so native stays unpinned.
 */
export function stickyStyle(top: number, background: string, zIndex: number): ViewStyle | undefined {
  if (!IS_WEB) return undefined;
  return { position: "sticky", top, zIndex, backgroundColor: background } as unknown as ViewStyle;
}

/**
 * Web: whether the pointer is within `radius` px of the element behind `ref`. Touch and native have no
 * pointer to follow, so the answer there is always true.
 */
export function usePointerNear(ref: RefObject<View | null>, radius: number): boolean {
  const [near, setNear] = useState(!IS_WEB);
  useEffect(() => {
    if (!IS_WEB) return;
    const onMove = (event: DomPointerEvent) => {
      const node = ref.current as unknown;
      if (!isElement(node)) return;
      const rect = node.getBoundingClientRect();
      const dx = Math.max(rect.left - event.clientX, 0, event.clientX - rect.right);
      const dy = Math.max(rect.top - event.clientY, 0, event.clientY - rect.bottom);
      setNear(dx * dx + dy * dy <= radius * radius);
    };
    const onLeave = () => setNear(false);
    document.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      document.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
    };
  }, [ref, radius]);
  return near;
}

declare const localStorage: { getItem(key: string): string | null } | undefined;

/** Web: a value the app keeps in local storage (where its AsyncStorage writes), or null. */
export function readLocalStorage(key: string): string | null {
  if (!IS_WEB) return null;
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Web: the React fiber react-dom keeps on a rendered DOM node, or null. */
export function reactFiberOf(node: unknown): unknown {
  if (!IS_WEB || typeof node !== "object" || node === null) return null;
  const key = Object.keys(node).find((name) => name.startsWith("__reactFiber$"));
  return key ? (node as Record<string, unknown>)[key] : null;
}

/** macOS shows ⌘ for the primary modifier; elsewhere it is Ctrl. */
export const IS_MAC = IS_WEB && /Mac|iPhone|iPad/.test(navigator.platform ?? navigator.userAgent);
/** Modifier keys held down, for presses whose event does not carry the flags. */
const held = new Set<string>();
let watchingKeys = false;

function watchHeldKeys(): void {
  if (watchingKeys || !IS_WEB) return;
  watchingKeys = true;
  window.addEventListener("keydown", (event) => held.add(event.key), true);
  window.addEventListener("keyup", (event) => held.delete(event.key), true);
  window.addEventListener("blur", () => held.clear(), true);
}
watchHeldKeys();

function pressFlag(event: unknown, flag: "shiftKey" | "metaKey" | "ctrlKey"): boolean {
  if (typeof event !== "object" || event === null) return false;
  if ((event as Record<string, unknown>)[flag] === true) return true;
  const native = (event as { nativeEvent?: Record<string, unknown> }).nativeEvent;
  return typeof native === "object" && native !== null && native[flag] === true;
}

/** Shift, and Cmd on macOS or Ctrl elsewhere, held during a press. Touch and native: neither. */
export function pressModifiers(event: unknown): { shift: boolean; mod: boolean } {
  if (!IS_WEB) return { shift: false, mod: false };
  const modKey = IS_MAC ? "Meta" : "Control";
  return {
    shift: pressFlag(event, "shiftKey") || held.has("Shift"),
    mod: pressFlag(event, IS_MAC ? "metaKey" : "ctrlKey") || held.has(modKey),
  };
}

/**
 * Web: Escape calls `onEscape` while `enabled`, and goes no further, so it never also interrupts the
 * agent in the open workspace.
 */
export function useEscapeKey(enabled: boolean, onEscape: () => void): void {
  useEffect(() => {
    if (!IS_WEB || !enabled) return;
    const onKey = (event: DomKeyEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onEscape();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled, onEscape]);
}

/** A key press as `useKeyDown` reports it. */
export interface KeyPress {
  readonly key: string;
  /** Physical key ("Digit1"), so Ctrl+digit still reads on layouts whose digit row types other characters. */
  readonly code: string;
  readonly meta: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
}

/**
 * Web and desktop: `handler` sees each key press before the app does, while `enabled`; returning true
 * stops the press there. Not available on mobile, which has no keyboard shortcuts.
 */
export function useKeyDown(enabled: boolean, handler: (press: KeyPress) => boolean): void {
  useEffect(() => {
    if (!IS_WEB || !enabled) return;
    const onKey = (event: DomKeyEvent) => {
      if (event.defaultPrevented) return;
      const handled = handler({
        key: event.key,
        code: event.code ?? "",
        meta: Boolean(event.metaKey),
        ctrl: Boolean(event.ctrlKey),
        alt: Boolean(event.altKey),
        shift: Boolean(event.shiftKey),
      });
      if (!handled) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [enabled, handler]);
}

/** Web: the browser's own tooltip on the element behind `ref`, for icon-only buttons. */
export function useNativeTooltip(ref: RefObject<View | null>, text: string): void {
  useEffect(() => {
    if (!IS_WEB) return;
    const node = ref.current as unknown;
    if (isElement(node)) node.title = text;
  }, [ref, text]);
}

/** A press event positioned at viewport point `(x, y)` for right-click context menus. */
function pointEventOf(x: number, y: number): unknown {
  return {
    currentTarget: {
      align: "left" as const,
      measureInWindow(done: (left: number, top: number, width: number, height: number) => void) {
        done(x, y, 0, 0);
      },
    },
  };
}

/**
 * Web and desktop: attaches a native `contextmenu` listener to `ref`, preventing the browser's menu
 * and opening a sidebar menu anchored at the pointer `(clientX, clientY)`.
 */
export function useContextMenu(
  ref: RefObject<View | null>,
  onContextMenu: ((event: unknown) => void) | null | undefined,
  active = true,
): void {
  const latest = useRef(onContextMenu);
  latest.current = onContextMenu;
  useEffect(() => {
    if (!IS_WEB || !active || !latest.current) return;
    const node = ref.current as unknown;
    if (!isElement(node)) return;
    const onMenu = (event: DomEvent) => {
      const handler = latest.current;
      if (!handler) return;
      const pointer = event as unknown as DomPointerEvent;
      event.preventDefault();
      event.stopPropagation();
      handler(pointEventOf(pointer.clientX, pointer.clientY));
    };
    node.addEventListener("contextmenu", onMenu);
    return () => node.removeEventListener("contextmenu", onMenu);
  }, [ref, active]);
}

/** Whether `openAppPath` can move Paseo to one of its own screens. */
export const CAN_OPEN_APP_PATH = IS_WEB;

/**
 * Web and desktop: opens a Paseo screen by its route path, the way the browser's back and forward buttons do.
 * Plugins have no navigation call for Paseo's own settings screens. Returns false on native.
 */
export function openAppPath(path: string): boolean {
  if (!IS_WEB) return false;
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  return true;
}

// Lucide icon nodes, the icon set Paseo draws its own hover card with.
type SvgNode = readonly [tag: string, attributes: Readonly<Record<string, string>>];
const ICONS = {
  status: [["circle", { cx: "12", cy: "12", r: "10" }], ["circle", { cx: "12", cy: "12", r: "1" }]],
  name: [["path", { d: "M12 4v16" }], ["path", { d: "M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2" }], ["path", { d: "M9 20h6" }]],
  branch: [["path", { d: "M15 6a9 9 0 0 0-9 9V3" }], ["circle", { cx: "18", cy: "6", r: "3" }], ["circle", { cx: "6", cy: "18", r: "3" }]],
  folder: [["path", { d: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" }]],
  project: [
    ["path", { d: "M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" }],
    ["path", { d: "M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12" }],
    ["path", { d: "M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17" }],
  ],
  server: [
    ["rect", { width: "20", height: "8", x: "2", y: "2", rx: "2", ry: "2" }],
    ["rect", { width: "20", height: "8", x: "2", y: "14", rx: "2", ry: "2" }],
    ["line", { x1: "6", x2: "6.01", y1: "6", y2: "6" }],
    ["line", { x1: "6", x2: "6.01", y1: "18", y2: "18" }],
  ],
  diff: [
    ["path", { d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" }],
    ["path", { d: "M9 10h6" }],
    ["path", { d: "M12 13V7" }],
    ["path", { d: "M9 17h6" }],
  ],
  pullRequest: [
    ["circle", { cx: "18", cy: "18", r: "3" }],
    ["circle", { cx: "6", cy: "6", r: "3" }],
    ["path", { d: "M13 6h3a2 2 0 0 1 2 2v7" }],
    ["line", { x1: "6", x2: "6", y1: "9", y2: "21" }],
  ],
  base: [["circle", { cx: "18", cy: "18", r: "3" }], ["circle", { cx: "6", cy: "6", r: "3" }], ["path", { d: "M6 21V9a9 9 0 0 0 9 9" }]],
  review: [
    ["path", { d: "M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" }],
    ["circle", { cx: "12", cy: "12", r: "3" }],
  ],
  alert: [
    ["path", { d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" }],
    ["path", { d: "M12 9v4" }],
    ["path", { d: "M12 17h.01" }],
  ],
  checks: [["circle", { cx: "12", cy: "12", r: "10" }], ["path", { d: "m9 12 2 2 4-4" }]],
  failed: [["circle", { cx: "12", cy: "12", r: "10" }], ["path", { d: "m15 9-6 6" }], ["path", { d: "m9 9 6 6" }]],
  services: [["path", { d: "M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2" }]],
  labels: [
    ["path", { d: "M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z" }],
    ["circle", { cx: "7.5", cy: "7.5", r: ".5", fill: "currentColor" }],
  ],
  activity: [["path", { d: "M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z" }]],
  created: [["circle", { cx: "12", cy: "12", r: "10" }], ["path", { d: "M12 6v6l4 2" }]],
  copy: [
    ["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2" }],
    ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" }],
  ],
  copied: [["path", { d: "M20 6 9 17l-5-5" }]],
} satisfies Record<string, readonly SvgNode[]>;

export type InfoCardIcon = Exclude<keyof typeof ICONS, "copy" | "copied">;

export interface InfoCardRow {
  readonly icon: InfoCardIcon;
  /** What the value is, as a tooltip: the card itself shows only the icon and the value. */
  readonly label: string;
  readonly value: string;
  readonly color?: string;
  /** Draws the value as colored pieces instead (a diff's additions and deletions); `value` stays the plain text. */
  readonly parts?: readonly { readonly text: string; readonly color: string }[];
  /** Opens the value, like a link. */
  readonly onPress?: () => void;
  /** Copies the value on click; the icon turns into a copy icon on hover and a check once copied. */
  readonly copy?: () => void;
  /** Draws a divider above the row, as Paseo's card does above its checks. */
  readonly divided?: boolean;
}

/** The stage track drawn under the card title: stations, the current one in `color`, and its name. */
export interface InfoCardStage {
  /** "CI · 4 of 5". */
  readonly heading: string;
  /** Who marked the stage or its sub-label ("soak 9/15"), muted after the heading. */
  readonly note: string | null;
  readonly index: number;
  readonly labels: readonly string[];
  readonly color: string;
}

/** A block of the card between the stage and the detail rows, as extensions describe them. */
export interface InfoCardSection {
  readonly title?: string;
  readonly callout?: { readonly title?: string; readonly body: string; readonly color: string };
  readonly lines?: readonly { readonly text: string; readonly color?: string }[];
  readonly rows?: readonly InfoCardRow[];
  readonly actions?: readonly { readonly label: string; readonly color?: string; readonly onPress: () => void }[];
}

export interface InfoCard {
  readonly title: string;
  readonly stage?: InfoCardStage;
  readonly sections?: readonly InfoCardSection[];
  readonly rows: readonly InfoCardRow[];
  /**
   * A ⋯ button beside the title. `event` carries the button as `currentTarget`, measurable like a press event,
   * so a menu can drop from it.
   */
  readonly onMenu?: (event: unknown) => void;
  readonly menuLabel?: string;
}

export interface InfoCardColors {
  readonly background: string;
  readonly border: string;
  readonly foreground: string;
  readonly muted: string;
}

/** Whether `showInfoCard` can show a card beside the sidebar. */
export const CAN_SHOW_INFO_CARD = IS_WEB;

const CARD_WIDTH = 280;
const CARD_GAP = 6;
const CARD_MARGIN = 8;
const HIDE_DELAY_MS = 140;

interface CardRequest {
  owner: object;
  anchor: DomNode;
  content: InfoCard;
  colors: InfoCardColors;
}

let cardNode: DomNode | null = null;
let cardOwner: object | null = null;
let cardOnMenu: ((event: unknown) => void) | undefined;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
let pointerOnCard = false;
const suppressTokens = new Set<object>();
const legacySuppressToken = {};
const isSuppressed = () => suppressTokens.size > 0;

const isElement = (value: unknown): value is DomNode =>
  typeof value === "object" && value !== null && typeof (value as DomNode).getBoundingClientRect === "function";

function clearHide(): void {
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = null;
}

function removeCard(): void {
  cardNode?.remove();
  cardNode = null;
  cardOwner = null;
  cardOnMenu = undefined;
  pointerOnCard = false;
}

function scheduleHide(): void {
  clearHide();
  hideTimer = setTimeout(() => {
    hideTimer = null;
    if (!pointerOnCard) removeCard();
  }, HIDE_DELAY_MS);
}

function element(tag: string, style: Record<string, string>, text?: string): DomNode {
  const node = document.createElement(tag);
  Object.assign(node.style, style);
  if (text !== undefined) node.textContent = text;
  return node;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const ICON_SIZE = 12;

function icon(nodes: readonly SvgNode[], color: string): DomNode {
  const svg = document.createElementNS(SVG_NS, "svg");
  const attributes: Record<string, string> = {
    width: String(ICON_SIZE),
    height: String(ICON_SIZE),
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: color,
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  };
  for (const [name, value] of Object.entries(attributes)) svg.setAttribute(name, value);
  Object.assign(svg.style, { flexShrink: "0", color });
  for (const [tag, shape] of nodes) {
    const child = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(shape)) child.setAttribute(name, value);
    svg.appendChild(child);
  }
  return svg;
}

function cardRow(row: InfoCardRow, colors: InfoCardColors): DomNode {
  const interactive = Boolean(row.onPress || row.copy);
  const restColor = row.color ?? colors.muted;
  const line = element("div", {
    display: "flex",
    alignItems: "center",
    gap: "6px",
    minWidth: "0",
    padding: "0 12px 8px",
    cursor: interactive ? "pointer" : "default",
  });
  line.title = row.label;
  const value = element(
    "div",
    { flex: "1", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: restColor },
    row.parts ? undefined : row.value,
  );
  row.parts?.forEach((part, index) => {
    if (index > 0) value.appendChild(element("span", {}, " "));
    value.appendChild(element("span", { color: part.color }, part.text));
  });
  let glyph = icon(ICONS[row.icon], restColor);
  const setGlyph = (nodes: readonly SvgNode[], color: string) => {
    const next = icon(nodes, color);
    line.replaceChild(next, glyph);
    glyph = next;
  };
  line.appendChild(glyph);
  line.appendChild(value);
  if (!interactive) return line;
  let copied = false;
  line.addEventListener("mouseenter", () => {
    value.style.color = row.color ?? colors.foreground;
    if (row.copy && !copied) setGlyph(ICONS.copy, colors.foreground);
  });
  line.addEventListener("mouseleave", () => {
    value.style.color = restColor;
    if (row.copy && !copied) setGlyph(ICONS[row.icon], restColor);
  });
  line.addEventListener("click", () => {
    if (row.onPress) {
      row.onPress();
      return;
    }
    row.copy?.();
    copied = true;
    setGlyph(ICONS.copied, colors.foreground);
    setTimeout(() => {
      copied = false;
      if (line.isConnected) setGlyph(ICONS[row.icon], restColor);
    }, 2000);
  });
  return line;
}

/** A press on `target` shaped like a React Native press event, capturing its rect before any card closes. */
function pressEventOf(target: DomNode): unknown {
  const rect = target.getBoundingClientRect();
  return {
    currentTarget: {
      measureInWindow(done: (x: number, y: number, width: number, height: number) => void) {
        done(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
      },
    },
  };
}

function hoverable(node: DomNode, rest: string, hover: string): void {
  node.style.background = rest;
  node.addEventListener("mouseenter", () => {
    node.style.background = hover;
  });
  node.addEventListener("mouseleave", () => {
    node.style.background = rest;
  });
}

function menuButton(onMenu: (event: unknown) => void, label: string, colors: InfoCardColors): DomNode {
  const button = element(
    "div",
    {
      flexShrink: "0",
      width: "24px",
      height: "20px",
      borderRadius: "6px",
      border: `1px solid ${colors.border}`,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      cursor: "pointer",
      color: colors.muted,
      fontSize: "13px",
      lineHeight: "13px",
      letterSpacing: "1px",
    },
    "···",
  );
  button.title = label;
  hoverable(button, "transparent", colors.border);
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    const pressEvent = pressEventOf(button);
    clearHide();
    removeCard();
    onMenu(pressEvent);
  });
  return button;
}

const STATION = 6;
const CURRENT_STATION = 9;

function stageBlock(stage: InfoCardStage, colors: InfoCardColors): DomNode {
  const block = element("div", { padding: "0 12px 10px" });
  const heading = element("div", { marginBottom: "8px", fontWeight: "600", color: colors.foreground });
  heading.appendChild(element("span", {}, stage.heading));
  if (stage.note) heading.appendChild(element("span", { fontWeight: "400", color: colors.muted }, ` · ${stage.note}`));
  block.appendChild(heading);
  const count = stage.labels.length;
  const track = element("div", { position: "relative", height: `${CURRENT_STATION}px`, margin: "0 4px" });
  const at = (index: number) => (count <= 1 ? "0%" : `${(index / (count - 1)) * 100}%`);
  // Travelled line up to the current station, dashed after it.
  track.appendChild(
    element("div", { position: "absolute", top: "3.5px", left: "0", width: at(stage.index), height: "2px", background: colors.muted, opacity: "0.6" }),
  );
  track.appendChild(
    element("div", {
      position: "absolute",
      top: "4px",
      left: at(stage.index),
      right: "0",
      height: "0",
      borderTop: `1px dashed ${colors.border}`,
    }),
  );
  for (let index = 0; index < count; index += 1) {
    const current = index === stage.index;
    const size = current ? CURRENT_STATION : STATION;
    track.appendChild(
      element("div", {
        position: "absolute",
        top: `${(CURRENT_STATION - size) / 2}px`,
        left: at(index),
        width: `${size}px`,
        height: `${size}px`,
        marginLeft: `${-size / 2}px`,
        borderRadius: "50%",
        boxSizing: "border-box",
        background: current ? stage.color : index < stage.index ? colors.muted : colors.background,
        border: index > stage.index ? `1.5px solid ${colors.border}` : "none",
        boxShadow: current ? `0 0 0 3px ${stage.color}33` : "none",
      }),
    );
  }
  block.appendChild(track);
  const labels = element("div", { display: "flex", justifyContent: "space-between", marginTop: "6px", fontSize: "10.5px", lineHeight: "14px" });
  stage.labels.forEach((label, index) => {
    labels.appendChild(
      element(
        "span",
        { color: index === stage.index ? colors.foreground : colors.muted, fontWeight: index === stage.index ? "600" : "400" },
        label,
      ),
    );
  });
  block.appendChild(labels);
  return block;
}

function sectionBlock(section: InfoCardSection, colors: InfoCardColors): DomNode {
  const block = element("div", { padding: "0 0 2px" });
  if (section.title) {
    block.appendChild(element("div", { padding: "0 12px 6px", fontSize: "11px", color: colors.muted, fontWeight: "600" }, section.title));
  }
  if (section.callout) {
    const { color } = section.callout;
    const callout = element("div", {
      margin: "0 12px 8px",
      padding: "7px 9px",
      borderRadius: "7px",
      border: `1px solid ${color}55`,
      background: `${color}1a`,
      color,
    });
    if (section.callout.title) callout.appendChild(element("div", { fontWeight: "600" }, section.callout.title));
    callout.appendChild(element("div", {}, section.callout.body));
    block.appendChild(callout);
  }
  for (const line of section.lines ?? []) {
    block.appendChild(element("div", { padding: "0 12px 6px", color: line.color ?? colors.muted }, line.text));
  }
  for (const row of section.rows ?? []) block.appendChild(cardRow(row, colors));
  if (section.actions && section.actions.length > 0) {
    const bar = element("div", { display: "flex", flexWrap: "wrap", gap: "6px", padding: "0 12px 10px" });
    for (const action of section.actions) {
      const button = element(
        "div",
        {
          padding: "3px 8px",
          borderRadius: "6px",
          border: `1px solid ${colors.border}`,
          color: action.color ?? colors.foreground,
          cursor: "pointer",
          fontSize: "11.5px",
        },
        action.label,
      );
      hoverable(button, "transparent", colors.border);
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        action.onPress();
      });
      bar.appendChild(button);
    }
    block.appendChild(bar);
  }
  return block;
}

function renderCard({ owner, anchor, content, colors }: CardRequest): void {
  if (!anchor.isConnected) return;
  if (!cardNode) {
    const node = element("div", {
      position: "fixed",
      zIndex: "1000",
      boxSizing: "border-box",
      width: `${CARD_WIDTH}px`,
      paddingTop: "8px",
      display: "flex",
      flexDirection: "column",
      borderRadius: "8px",
      borderStyle: "solid",
      borderWidth: "1px",
      boxShadow: "0 4px 8px rgba(0, 0, 0, 0.2)",
      fontSize: "12px",
      lineHeight: "16px",
    });
    node.addEventListener("mouseenter", () => {
      pointerOnCard = true;
      clearHide();
    });
    node.addEventListener("mouseleave", () => {
      pointerOnCard = false;
      scheduleHide();
    });
    node.addEventListener("contextmenu", (event) => {
      if (!cardOnMenu) return;
      const pointer = event as unknown as DomPointerEvent;
      event.preventDefault();
      event.stopPropagation();
      const handler = cardOnMenu;
      clearHide();
      removeCard();
      handler(pointEventOf(pointer.clientX, pointer.clientY));
    });
    document.body.appendChild(node);
    cardNode = node;
  }
  const node = cardNode;
  cardOwner = owner;
  cardOnMenu = content.onMenu;
  Object.assign(node.style, {
    background: colors.background,
    borderColor: colors.border,
    color: colors.foreground,
    fontFamily: window.getComputedStyle(anchor).fontFamily,
  });
  node.replaceChildren();
  const header = element("div", { display: "flex", alignItems: "flex-start", gap: "8px", padding: "0 12px 8px" });
  header.appendChild(
    element(
      "div",
      { flex: "1", minWidth: "0", fontSize: "14px", lineHeight: "20px", overflowWrap: "anywhere", color: colors.foreground },
      content.title,
    ),
  );
  if (content.onMenu) header.appendChild(menuButton(content.onMenu, content.menuLabel ?? "", colors));
  node.appendChild(header);
  if (content.stage) node.appendChild(stageBlock(content.stage, colors));
  for (const section of content.sections ?? []) node.appendChild(sectionBlock(section, colors));
  if ((content.stage || (content.sections?.length ?? 0) > 0) && content.rows.length > 0) {
    node.appendChild(element("div", { height: "1px", margin: "0 0 8px", background: colors.border }));
  }
  for (const row of content.rows) {
    if (row.divided) node.appendChild(element("div", { height: "1px", margin: "0 0 8px", background: colors.border }));
    node.appendChild(cardRow(row, colors));
  }
  const rect = anchor.getBoundingClientRect();
  const fitsRight = rect.right + CARD_GAP + CARD_WIDTH <= window.innerWidth - CARD_MARGIN;
  const left = fitsRight ? rect.right + CARD_GAP : Math.max(CARD_MARGIN, rect.left - CARD_GAP - CARD_WIDTH);
  const top = Math.max(CARD_MARGIN, Math.min(rect.top, window.innerHeight - CARD_MARGIN - node.offsetHeight));
  Object.assign(node.style, { left: `${left}px`, top: `${top}px` });
}

/**
 * Web and desktop: shows a details card immediately beside `anchor` (a row's node), outside the sidebar,
 * which clips anything drawn inside it. Calling again for the shown owner updates the card in place.
 */
export function showInfoCard(owner: object, anchor: unknown, content: InfoCard, colors: InfoCardColors): void {
  if (!IS_WEB || isSuppressed() || !isElement(anchor)) return;
  clearHide();
  renderCard({ owner, anchor, content, colors });
}

/** Hides `owner`'s card after a short grace period, kept while the pointer is on the card. */
export function hideInfoCard(owner: object): void {
  if (!IS_WEB) return;
  if (cardOwner === owner) scheduleHide();
}

/** While suppressed (a drag), no card shows and any shown card closes. */
export function suppressInfoCards(suppressed: boolean): void {
  if (suppressed) {
    suppressTokens.add(legacySuppressToken);
    clearHide();
    removeCard();
  } else {
    suppressTokens.delete(legacySuppressToken);
  }
}

/** Web: switches the window cursor to `grabbing` during an active drag so it never flickers back to pointer/text. */
export function setDraggingCursor(active: boolean): void {
  if (!IS_WEB) return;
  document.body.style.cursor = active ? "grabbing" : "";
}

/** Suppresses hover info cards while `active` (for example while a dropdown or modal is open). */
export function useSuppressInfoCards(active: boolean): void {
  const token = useMemo(() => ({}), []);
  useEffect(() => {
    if (!IS_WEB || !active) return;
    suppressTokens.add(token);
    clearHide();
    removeCard();
    return () => {
      suppressTokens.delete(token);
    };
  }, [active, token]);
}

export function clientRect(node: unknown) {
  return IS_WEB && isElement(node) ? node.getBoundingClientRect() : null;
}
