import type { PluginTheme } from "@getpaseo/plugin";
import { type RefObject, useEffect, useState } from "react";
import { Linking, Platform, type View, type ViewStyle } from "react-native";

// This plugin typechecks without the DOM library. Declare only what this module uses.
interface DomElement {
  parentElement: DomElement | null;
}
declare const window: {
  open(url: string, target: string, features: string): unknown;
  getComputedStyle(element: DomElement): { backgroundColor: string; fontFamily: string };
  addEventListener(type: "click" | "popstate", listener: (event: DomEvent) => void, capture: boolean): void;
  removeEventListener(type: "click", listener: (event: DomEvent) => void, capture: boolean): void;
  dispatchEvent(event: unknown): boolean;
  innerHeight: number;
  innerWidth: number;
  history: { pushState(state: unknown, title: string, url: string): void };
};
declare const PopStateEvent: new (type: string, init: { state: unknown }) => unknown;
interface DomEvent {
  stopPropagation(): void;
  preventDefault(): void;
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
  appendChild(node: DomNode): void;
  replaceChildren(): void;
  click(): void;
  remove(): void;
  getBoundingClientRect(): { top: number; right: number; bottom: number; left: number };
}
declare const document: {
  createElement(tag: string): DomNode;
  body: { appendChild(node: DomNode): void };
};

const IS_WEB = Platform.OS === "web";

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

export interface InfoCardRow {
  readonly label: string;
  readonly value: string;
  readonly color?: string;
  /** Makes the value a link. */
  readonly onPress?: () => void;
  /** A text button after the value; its label reads `done` for a moment after a press. */
  readonly action?: { readonly label: string; readonly done: string; run(): void };
}

export interface InfoCard {
  readonly title: string;
  readonly rows: readonly InfoCardRow[];
}

export interface InfoCardColors {
  readonly background: string;
  readonly border: string;
  readonly foreground: string;
  readonly muted: string;
  readonly accent: string;
}

/** Whether `showInfoCard` can show a card beside the sidebar. */
export const CAN_SHOW_INFO_CARD = IS_WEB;

const CARD_WIDTH = 280;
const CARD_GAP = 6;
const CARD_MARGIN = 8;
const SHOW_DELAY_MS = 450;
const HIDE_DELAY_MS = 140;

interface CardRequest {
  owner: object;
  anchor: DomNode;
  content: InfoCard;
  colors: InfoCardColors;
}

let cardNode: DomNode | null = null;
let cardOwner: object | null = null;
let pending: CardRequest | null = null;
let showTimer: ReturnType<typeof setTimeout> | null = null;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
let pointerOnCard = false;
let cardsSuppressed = false;

const isElement = (value: unknown): value is DomNode =>
  typeof value === "object" && value !== null && typeof (value as DomNode).getBoundingClientRect === "function";

function clearShow(): void {
  if (showTimer) clearTimeout(showTimer);
  showTimer = null;
  pending = null;
}

function clearHide(): void {
  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = null;
}

function removeCard(): void {
  cardNode?.remove();
  cardNode = null;
  cardOwner = null;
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

function cardRow(row: InfoCardRow, colors: InfoCardColors): DomNode {
  const line = element("div", { display: "flex", alignItems: "baseline", gap: "8px", minWidth: "0" });
  line.appendChild(element("div", { width: "72px", flexShrink: "0", color: colors.muted }, row.label));
  const value = element(
    "div",
    {
      flex: "1",
      minWidth: "0",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      color: row.color ?? colors.foreground,
      cursor: row.onPress ? "pointer" : "default",
      textDecoration: row.onPress ? "underline" : "none",
      textDecorationColor: "transparent",
    },
    row.value,
  );
  value.title = row.value;
  const press = row.onPress;
  if (press) {
    value.addEventListener("click", () => press());
    value.addEventListener("mouseenter", () => {
      value.style.textDecorationColor = "currentColor";
    });
    value.addEventListener("mouseleave", () => {
      value.style.textDecorationColor = "transparent";
    });
  }
  line.appendChild(value);
  const action = row.action;
  if (action) {
    const button = element(
      "button",
      {
        flexShrink: "0",
        padding: "0",
        border: "0",
        background: "transparent",
        color: colors.accent,
        font: "inherit",
        cursor: "pointer",
      },
      action.label,
    );
    button.type = "button";
    button.addEventListener("click", () => {
      action.run();
      button.textContent = action.done;
      setTimeout(() => {
        button.textContent = action.label;
      }, 1200);
    });
    line.appendChild(button);
  }
  return line;
}

function renderCard({ owner, anchor, content, colors }: CardRequest): void {
  if (!anchor.isConnected) return;
  if (!cardNode) {
    const node = element("div", {
      position: "fixed",
      zIndex: "2147483000",
      boxSizing: "border-box",
      width: `${CARD_WIDTH}px`,
      padding: "10px 12px",
      display: "flex",
      flexDirection: "column",
      gap: "5px",
      borderRadius: "8px",
      borderStyle: "solid",
      borderWidth: "1px",
      boxShadow: "0 8px 24px rgba(0, 0, 0, 0.24)",
      fontSize: "12px",
      lineHeight: "17px",
    });
    node.addEventListener("mouseenter", () => {
      pointerOnCard = true;
      clearHide();
    });
    node.addEventListener("mouseleave", () => {
      pointerOnCard = false;
      scheduleHide();
    });
    document.body.appendChild(node);
    cardNode = node;
  }
  const node = cardNode;
  cardOwner = owner;
  Object.assign(node.style, {
    background: colors.background,
    borderColor: colors.border,
    color: colors.foreground,
    fontFamily: window.getComputedStyle(anchor).fontFamily,
  });
  node.replaceChildren();
  node.appendChild(
    element("div", { fontSize: "13px", lineHeight: "18px", fontWeight: "600", overflowWrap: "anywhere", marginBottom: "2px" }, content.title),
  );
  for (const row of content.rows) node.appendChild(cardRow(row, colors));
  const rect = anchor.getBoundingClientRect();
  const fitsRight = rect.right + CARD_GAP + CARD_WIDTH <= window.innerWidth - CARD_MARGIN;
  const left = fitsRight ? rect.right + CARD_GAP : Math.max(CARD_MARGIN, rect.left - CARD_GAP - CARD_WIDTH);
  const top = Math.max(CARD_MARGIN, Math.min(rect.top, window.innerHeight - CARD_MARGIN - node.offsetHeight));
  Object.assign(node.style, { left: `${left}px`, top: `${top}px` });
}

/**
 * Web and desktop: shows a details card beside `anchor` (a row's node), outside the sidebar, which clips anything
 * drawn inside it. The first card waits for a short hover; while one is up, the next row's card replaces it at once.
 * Calling again for the shown owner updates the card in place.
 */
export function showInfoCard(owner: object, anchor: unknown, content: InfoCard, colors: InfoCardColors): void {
  if (!IS_WEB || cardsSuppressed || !isElement(anchor)) return;
  clearHide();
  const request: CardRequest = { owner, anchor, content, colors };
  if (cardNode) {
    clearShow();
    renderCard(request);
    return;
  }
  pending = request;
  if (showTimer) return;
  showTimer = setTimeout(() => {
    showTimer = null;
    const next = pending;
    pending = null;
    if (next && !cardsSuppressed) renderCard(next);
  }, SHOW_DELAY_MS);
}

/** Hides `owner`'s card after a short grace period, kept while the pointer is on the card. */
export function hideInfoCard(owner: object): void {
  if (!IS_WEB) return;
  if (pending?.owner === owner) clearShow();
  if (cardOwner === owner) scheduleHide();
}

/** While suppressed (a drag), no card shows and any shown card closes. */
export function suppressInfoCards(suppressed: boolean): void {
  cardsSuppressed = suppressed;
  if (!suppressed) return;
  clearShow();
  clearHide();
  removeCard();
}
