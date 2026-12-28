/*
 * Everything this plugin assumes about Paseo's own DOM. Paseo has no plugin API
 * for chat text selection, so these selectors are the contract; when a Paseo
 * release renames one, this file is the place to fix.
 *
 * Compact attachment selectors checked against Paseo 0.22.1. The plugin row and
 * Markdown root selectors were checked against Paseo 0.21.3 (desktop); where
 * they are absent, only `assistant-message` bodies count, as before.
 *
 * `hostMarkdown`, `nearestUnique` and the palette come from paseo-quote by
 * Chechulin Serhii (MIT), https://github.com/keefeere/paseo-quote.
 */

declare const document: any;
declare const window: any;
declare const DataTransfer: any;
declare const ClipboardEvent: any;

/** One chat transcript. Inactive tabs keep theirs mounted with `display: none`. */
export const CHAT_SCROLL = '[data-testid="agent-chat-scroll"]';
/** The React root the app renders into. */
const APP_ROOT = "#root";
/**
 * Layers drawn over the chat: popovers, menus and sheets portal into
 * `#overlay-root` (z-index 1); a modal is marked `aria-modal`.
 */
const OVERLAY_LAYER = '#overlay-root, [aria-modal="true"]';
/** A chat row, positioned by the virtualized list. Its id survives re-renders. */
export const MESSAGE_ROW = "[data-message-id]";
export const MESSAGE_ID_ATTRIBUTE = "data-message-id";
/** The rendered Markdown of an assistant reply, inside a row. */
export const ASSISTANT_MESSAGE = '[data-testid="assistant-message"]';
/**
 * A row a timeline plugin drew in place of the default renderer (`kind:
 * "plugin"`). Its reply text may come without `assistant-message`.
 */
const PLUGIN_ROW = '[data-plugin-row="true"]';
/**
 * A block group inside a `<Markdown>` the app renders, plugin ones included
 * (web only): one per streamed chunk, so one for a plugin's non-streaming
 * `<Markdown>`. Part of the host's copy serialization.
 */
const PLUGIN_MARKDOWN = "[data-paseo-markdown-image-sources]";
/**
 * Not Paseo's: another plugin marks a quotable part of its own row with
 * `data-annotatable="true"`, controls included, and may name it for the agent
 * with `data-annotatable-section`. FDX Grill marks each question.
 */
const ANNOTATABLE = '[data-annotatable="true"]';
const ANNOTATABLE_SECTION_ATTRIBUTE = "data-annotatable-section";
/** Content the host's copy handler skips. */
const MARKDOWN_IGNORE = '[data-paseo-markdown-ignore="true"]';
/** A split-view pane; its tab row names the agent whose chat it shows. */
const PANE = '[data-testid^="workspace-pane-"]';
const ACTIVE_AGENT_TAB = '[data-testid^="workspace-tab-agent_"][aria-selected="true"]';
const AGENT_TAB_PREFIX = "workspace-tab-agent_";
const ATTACHMENT_TRAY = '[data-testid="composer-attachment-tray"]';
const ATTACHMENT_SUMMARY = '[data-testid="attachment-summary"]';
const ATTACHMENT_LINE = '[data-testid="attachment-line"]';
/** Wrapper around a plugin attachment body and its optional remove button. */
export const PLUGIN_CHIP = '[data-testid="composer-plugin-resource-attachment-pill"]';
/** A sent user message, inside its chat row. Its attachments render as cards with a title and a subtitle. */
export const USER_MESSAGE = '[data-testid="user-message"]';
const BUTTON = 'button, [role="button"]';
/** The virtualized list's position of a row. */
const ROW_INDEX_ATTRIBUTE = "data-index";
export function indexedRows(scroller: any): any[] {
  return Array.from(scroller.querySelectorAll("[" + ROW_INDEX_ATTRIBUTE + "]"));
}
/** Markdown serialization hints on rendered assistant messages. */
const MARKDOWN_TAG_ATTRIBUTE = "data-paseo-markdown-tag";
const CODE_BLOCK = '[data-paseo-markdown-tag="pre"]';
const CODE_SPAN = '[data-paseo-markdown-tag="code"]';
const CODE_LANGUAGE_ATTRIBUTE = "data-paseo-markdown-language";
const BLOCK_TAGS = ["p", "pre", "li", "td", "th", "blockquote", "h1", "h2", "h3", "h4", "h5", "h6"] as const;
const BLOCK = [
  ...BLOCK_TAGS.flatMap((tag) => [tag, `[${MARKDOWN_TAG_ATTRIBUTE}="${tag}"]`]),
  '[role="math"][data-display="block"]',
].join(",");

const ELEMENT_NODE = 1;

export function isWeb(): boolean {
  return typeof document !== "undefined" && typeof window !== "undefined" && Boolean(document.body);
}

export function elementOf(node: any): any | null {
  if (!node) return null;
  return node.nodeType === ELEMENT_NODE ? node : node.parentElement;
}

/**
 * Whether `element` belongs to a layer over the chat: `#overlay-root`, a modal,
 * or a portal beside the app root (React Native Web mounts `<Modal>`, the
 * attachment lightbox among them, in a `body` child of its own).
 */
export function isOverlayLayer(element: any): boolean {
  if (!element?.closest) return false;
  if (element.closest(OVERLAY_LAYER)) return true;
  const app = document.querySelector(APP_ROOT);
  if (!app || element === document.body || element === document.documentElement) return false;
  return !app.contains(element) && document.body.contains(element);
}

export function isVisible(element: any): boolean {
  return Boolean(element) && element.getClientRects().length > 0;
}

/**
 * The reply bodies of one chat row, in document order. A row that marks its
 * bodies as `assistant-message` (a plain reply, or a plugin row that marks each
 * part) is taken at its word, so a widget's own Markdown stays out, even when
 * the marked parts are collapsed. A plugin row without those marks offers its
 * `ANNOTATABLE` parts and its rendered Markdown, minus sent user messages, controls, ignored content, hidden parts, and Markdown nested inside
 * another body. Content of another row nested in this one never counts.
 */
function replyRootsIn(row: any): any[] {
  if (!row) return [];
  const own = (element: any) => element.closest(MESSAGE_ROW) === row;
  // Marked bodies win even when all of them are collapsed, so a hidden part
  // never hands the row over to a widget's Markdown.
  const marked = (Array.from(row.querySelectorAll(ASSISTANT_MESSAGE)) as any[]).filter(own);
  let candidates = marked.filter(isVisible);
  if (marked.length === 0 && row.matches(PLUGIN_ROW)) {
    candidates = (Array.from(row.querySelectorAll(`${ANNOTATABLE}, ${PLUGIN_MARKDOWN}`)) as any[]).filter(
      (element) =>
        own(element) &&
        isVisible(element) &&
        !element.closest(USER_MESSAGE) &&
        !element.closest(BUTTON) &&
        !element.closest(MARKDOWN_IGNORE),
    );
  }
  return candidates.filter((element) => !candidates.some((other) => other !== element && other.contains(element)));
}

/** What the plugin that drew this body calls it, or null. */
export function sectionOf(root: any): string | null {
  return root.getAttribute(ANNOTATABLE_SECTION_ATTRIBUTE)?.trim() || null;
}

/** The reply a node belongs to: its row and the reply body holding it. */
export function replyOf(node: any): { row: any; root: any; messageId: string } | null {
  const element = elementOf(node);
  const row = element?.closest(MESSAGE_ROW);
  const messageId = row?.getAttribute(MESSAGE_ID_ATTRIBUTE);
  if (!row || !messageId) return null;
  const root = replyRootsIn(row).find((candidate) => candidate.contains(element));
  return root ? { row, root, messageId } : null;
}

/**
 * Every visible reply body with this row id in this agent's chat, in document
 * order. Empty when the row is not mounted.
 */
export function findReplies(messageId: string, agentId: string): Array<{ row: any; root: any }> {
  const rows = document.querySelectorAll(`[${MESSAGE_ID_ATTRIBUTE}="${window.CSS.escape(messageId)}"]`);
  const replies: Array<{ row: any; root: any }> = [];
  for (const row of Array.from(rows) as any[]) {
    if (!isVisible(row) || agentIdFor(row) !== agentId) continue;
    for (const root of replyRootsIn(row)) replies.push({ row, root });
  }
  return replies;
}

/** The row's list position, or null when the list does not expose one. */
export function rowIndexOf(row: any): number | null {
  const value = Number.parseInt(row?.getAttribute(ROW_INDEX_ATTRIBUTE) ?? "", 10);
  return Number.isInteger(value) ? value : null;
}

/** The visible chat transcript in the same pane as `element`. */
export function chatScrollFor(element: any): any | null {
  return nearestUnique(element, CHAT_SCROLL);
}

/** The agent of the pane holding keyboard focus, if it shows a chat. */
export function focusedAgentId(): string | null {
  const active = document.activeElement;
  return active && active !== document.body ? agentIdFor(active) : null;
}

/** The agent whose chat shows `element`, read from the pane's selected tab. */
export function agentIdFor(element: any): string | null {
  return agentIdOf(nearestUnique(element, ACTIVE_AGENT_TAB));
}

/** Agents whose chat is on screen, one per visible pane. */
export function visibleAgentIds(): string[] {
  const ids: string[] = [];
  for (const tab of Array.from(document.querySelectorAll(ACTIVE_AGENT_TAB)) as any[]) {
    const id = isVisible(tab) ? agentIdOf(tab) : null;
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * The first visible match walking up from `from`, stopping at its pane. Two
 * visible matches at the same level mean two chats share it: no answer beats a
 * wrong one.
 */
function nearestUnique(from: any, selector: string): any | null {
  for (let node = from?.parentElement; node; node = node.parentElement) {
    const visible = (Array.from(node.querySelectorAll(selector)) as any[]).filter(isVisible);
    if (visible.length === 1) return visible[0];
    if (visible.length > 1 || node.matches(PANE)) return null;
  }
  return null;
}

function agentIdOf(tab: any | null): string | null {
  const testId: string | null | undefined = tab?.getAttribute("data-testid");
  return testId?.startsWith(AGENT_TAB_PREFIX) ? testId.slice(AGENT_TAB_PREFIX.length) || null : null;
}

// ---------------------------------------------------------------------------
// Attachment chips and the cards of sent messages.

/** Title and subtitle texts of an attachment label. */
export interface AttachmentLabelText {
  title: string;
  subtitle: string;
}

/** A sent message's attachment card, matched by its subtitle. */
export interface SentAttachmentCard {
  card: any;
  title: string;
  subtitle: string;
}

/** Escape a double-quoted CSS attribute value. Terminate hex escapes before any following digit. */
function esc(value: string): string {
  return value.replace(/["\\\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (char) =>
    char === '"' || char === "\\" ? "\\" + char : "\\" + char.charCodeAt(0).toString(16) + " ");
}

/** The composer of one chat: the text editor, the attachment tray and the toolbar. */
const MESSAGE_INPUT_ROOT = '[data-testid="message-input-root"]';
/** A textarea until Paseo 0.22, a rich-text element since 0.23. */
const COMPOSER_EDITOR = "textarea, [data-prompt-editor]";
const ROWS_HOST = "data-fdx-noter-rows";

/** The chat can scroll behind the floating composer, including its pills and queue. */
export function chatBounds(scroller: any) {
  const rect = scroller.getBoundingClientRect();
  let bottom = Math.min(window.innerHeight, rect.bottom);
  const pane = scroller.closest(PANE);
  for (const root of pane?.querySelectorAll(`${MESSAGE_INPUT_ROOT}, [data-testid="composer-dock-header"]`) ?? []) {
    if (root.closest(PANE) !== pane || !isVisible(root)) continue;
    // Include the whole composer branch up to its shared parent with the chat.
    for (let node = root; node && node !== pane && !node.contains(scroller); node = node.parentElement) {
      const box = node.getBoundingClientRect();
      if (box.top > rect.top && box.left < rect.right && box.right > rect.left) bottom = Math.min(bottom, box.top);
    }
  }
  return { left: Math.max(0, rect.left), right: Math.min(window.innerWidth, rect.right), top: Math.max(0, rect.top), bottom };
}

/**
 * Visible composers with their agent and attachment tray. In Paseo 0.22.1 the
 * tray is a direct child of the input wrapper, before the text surface, and
 * exists only while the composer holds attachments.
 */
export function composerInputs(): Array<{ root: any; agentId: string; tray: any | null; editor: any | null }> {
  const out: Array<{ root: any; agentId: string; tray: any | null; editor: any | null }> = [];
  for (const root of Array.from(document.querySelectorAll(MESSAGE_INPUT_ROOT)) as any[]) {
    if (!isVisible(root)) continue;
    const agentId = agentIdFor(root);
    if (!agentId) continue;
    out.push({ root, agentId, tray: root.querySelector(ATTACHMENT_TRAY), editor: root.querySelector(COMPOSER_EDITOR) });
  }
  return out;
}

/** The text editor of the composer holding `node`. */
export function composerEditorOf(node: any): any | null {
  return elementOf(node)?.closest(MESSAGE_INPUT_ROOT)?.querySelector(COMPOSER_EDITOR) ?? null;
}

/** What the user wrote. An inline file or command pill counts as text even if it shows none. */
export function editorText(editor: any): string {
  if (typeof editor.value === "string") return editor.value;
  if (editor.hasAttribute("data-empty")) return "";
  return editor.innerText || "\uFFFC";
}

/** The composer holding `node`: its agent, its text and whether `node` is in its send button. */
export function composerAt(node: any): { agentId: string; text: string; inEditor: boolean; inSend: boolean } | null {
  const element = elementOf(node);
  const root = element?.closest(MESSAGE_INPUT_ROOT);
  const editor = root?.querySelector(COMPOSER_EDITOR);
  const agentId = root ? agentIdFor(root) : null;
  if (!editor || !agentId) return null;
  // Paseo gives the send button no test id. It is its last button while there is something to send.
  const send = (Array.from(root.querySelectorAll(BUTTON)) as any[])
    .filter((button) => !button.closest(`[${ROWS_HOST}], ${ATTACHMENT_TRAY}`)).at(-1);
  return { agentId, text: editorText(editor), inEditor: editor.contains(element), inSend: Boolean(send?.contains(element)) };
}

/** Attachments of every kind in a tray, uploads in progress included. */
export function trayEntryCount(tray: any): number {
  const pills = tray.querySelectorAll(
    '[data-testid^="composer-"][data-testid$="-pill"], [data-testid="composer-pending-file-attachment"]',
  ).length;
  if (pills > 0) return pills;
  // A collapsed Paseo 0.22.1 tray is a summary line, a list of untagged entries then the summary button.
  return tray.querySelector(ATTACHMENT_LINE)?.firstElementChild?.children.length ?? 0;
}

/** Marks a node of ours placed in the composer; `hideTray` hides the tray right after it. */
export const ROWS_HOST_ATTRIBUTE = ROWS_HOST;
export const ROWS_CSS = `[${ROWS_HOST}][data-hide-tray] + ${ATTACHMENT_TRAY} { display: none !important; }`;

/** Paseo 0.22.1 renders cluster, count, kinds and chevron as direct children. */
export function summaryKindsCss(agentIds: readonly string[], sentMessageIds: readonly string[]): string {
  const kinds = `${ATTACHMENT_SUMMARY} > :nth-child(3)`;
  const selectors = [
    ...agentIds.map(id =>
      `${PANE}:has([data-testid="${AGENT_TAB_PREFIX}${esc(id)}"][aria-selected="true"]) ${ATTACHMENT_TRAY} ${kinds}`),
    ...sentMessageIds.map(id => `[${MESSAGE_ID_ATTRIBUTE}="${esc(id)}"] ${USER_MESSAGE} ${kinds}`),
  ];
  return selectors.length ? selectors.join(",\n") + " { display: none !important; }" : "";
}

/** A read-only summary when the provider returns a user row without its cards. */
export function sentNotesCss(messageId: string, lines: readonly string[]): string {
  // The message column holds the bubble first, then the time and its buttons.
  return `[${MESSAGE_ID_ATTRIBUTE}="${esc(messageId)}"] ${USER_MESSAGE} > :first-child > :first-child::before { ` +
    `content: "${esc(lines.join("\n"))}"; display: block; white-space: pre-wrap; overflow-wrap: anywhere; ` +
    `font-size: 13px; line-height: 1.45; opacity: .8; margin-bottom: 8px; padding-inline-start: 8px; ` +
    `border-inline-start: 2px solid currentColor; }`;
}

/** The plugin chip under `node`, if any. */
export function pluginChipOf(node: any): any | null {
  return elementOf(node)?.closest(PLUGIN_CHIP) ?? null;
}

export function pluginChipBodyOf(chip: any): any | null {
  return chip?.querySelector(BUTTON) ?? null;
}

export function pluginChipOpenLabel(chip: any): string {
  return pluginChipBodyOf(chip)?.getAttribute("aria-label") ?? "";
}

export function isPluginChipRemove(node: any): boolean {
  const button = elementOf(node)?.closest(BUTTON);
  const chip = pluginChipOf(button);
  return Boolean(chip && button !== pluginChipBodyOf(chip));
}

export function scrollForAgent(agentId: string): any | null {
  const chats = (Array.from(document.querySelectorAll(CHAT_SCROLL)) as any[])
    .filter((chat) => isVisible(chat) && agentIdFor(chat) === agentId);
  return chats.length === 1 ? chats[0] : null;
}

/** The title and subtitle inside a chip or card, read as its last two leaf texts. */
export function attachmentLabelOf(container: any): AttachmentLabelText | null {
  const texts = leafTexts(pluginChipBodyOf(container) ?? container);
  if (texts.length < 2) return null;
  const subtitle = texts[texts.length - 1]!;
  const title = texts[texts.length - 2]!;
  return { title: title.textContent.trim(), subtitle: subtitle.textContent.trim() };
}

/** Chat rows of sent user messages that are on screen. */
export function sentMessageRows(): Array<{ row: any; messageId: string; index: number | null }> {
  const rows: Array<{ row: any; messageId: string; index: number | null }> = [];
  for (const message of Array.from(document.querySelectorAll(USER_MESSAGE)) as any[]) {
    const row = message.closest(MESSAGE_ROW);
    const messageId = row?.getAttribute(MESSAGE_ID_ATTRIBUTE);
    if (!row || !messageId || !isVisible(row)) continue;
    rows.push({ row, messageId, index: rowIndexOf(row) });
  }
  return rows;
}

/** A collapsed line keeps its chips for measurement. Only binding may read those. */
export function sentAttachmentCards(
  row: any,
  accepts: (subtitle: string) => boolean,
  { includeHidden = false }: { includeHidden?: boolean } = {},
): SentAttachmentCard[] {
  const message = row.matches?.(USER_MESSAGE) ? row : row.querySelector(USER_MESSAGE);
  if (!message) return [];
  const cards: SentAttachmentCard[] = [];
  for (const line of message.querySelectorAll(ATTACHMENT_LINE)) {
    for (const button of line.querySelectorAll(BUTTON)) {
      if (button.closest(ATTACHMENT_SUMMARY)) continue;
      if (!includeHidden && (button.closest('[aria-hidden="true"]') ||
          !isVisible(button) || window.getComputedStyle(button).visibility === "hidden")) continue;
      const card = button.parentElement;
      const label = attachmentLabelOf(button);
      if (card && card !== line && label && accepts(label.subtitle)) cards.push({ card, ...label });
    }
  }
  return cards;
}

/** The sent card under `node`, with its chat row. */
export function sentCardOf(
  node: any,
  accepts: (subtitle: string) => boolean,
): { card: SentAttachmentCard; row: any; messageId: string } | null {
  const element = elementOf(node);
  const message = element?.closest(USER_MESSAGE);
  const row = message?.closest(MESSAGE_ROW);
  const messageId = row?.getAttribute(MESSAGE_ID_ATTRIBUTE);
  if (!message || !row || !messageId) return null;
  const card = sentAttachmentCards(message, accepts).find((item) => item.card.contains(element));
  return card ? { card, row, messageId } : null;
}

/** Elements with text and no child elements, in document order. */
function leafTexts(container: any): any[] {
  const out: any[] = [];
  for (const element of Array.from(container.querySelectorAll("*")) as any[]) {
    if (element.childElementCount === 0 && element.textContent.trim()) out.push(element);
  }
  return out;
}

/** Set when the whole selection sits in one code block or code span. */
export function codeOf(range: any): { language: string | null } | null {
  const common = elementOf(range.commonAncestorContainer);
  const block = common?.closest(CODE_BLOCK) ?? null;
  if (!block && !common?.closest(CODE_SPAN)) return null;
  return { language: block?.getAttribute(CODE_LANGUAGE_ATTRIBUTE) ?? null };
}

/** Innermost block element holding `node` inside `root`, or null when none matches. */
export function blockOf(node: any, root: any): any | null {
  // Outside Markdown a plugin draws plain React Native text; its outer element carries `dir`.
  const selector = root.matches?.(ANNOTATABLE) ? `${BLOCK},[dir]` : BLOCK;
  const block = elementOf(node)?.closest(selector) ?? null;
  return block && block !== root && root.contains(block) ? block : null;
}

/** Markdown heading level (1..6) for a block element, or null for non-headings. */
export function headingLevelOf(element: any): number | null {
  const tag = markdownTagOf(element);
  const match = /^h([1-6])$/.exec(tag);
  return match ? Number(match[1]) : null;
}

/** True when a block element represents a fenced code block. */
export function isCodeBlock(element: any): boolean {
  return markdownTagOf(element) === "pre";
}

function markdownTagOf(element: any): string {
  if (!element) return "";
  return String(element.getAttribute?.(MARKDOWN_TAG_ATTRIBUTE) || element.tagName || "").toLowerCase();
}

/**
 * The selection as Markdown, from the host's own copy handler. A synthetic copy
 * event with a private DataTransfer runs that handler without touching the
 * system clipboard. Selections the handler does not own come back null.
 */
export function hostMarkdown(target: any): string | null {
  if (typeof ClipboardEvent === "undefined" || typeof DataTransfer === "undefined") return null;
  try {
    const clipboardData = new DataTransfer();
    const event = new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData });
    target.dispatchEvent(event);
    if (!event.defaultPrevented) return null;
    const text: string = clipboardData.getData("text/plain");
    return text.trim() ? text : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Colors, read from the chat itself so popups follow every theme.

type Rgba = [number, number, number, number];

function parseColor(value: string): Rgba | null {
  const match = /rgba?\(([^)]+)\)/.exec(value);
  if (!match) return null;
  const parts = match[1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
  if (parts.length < 3 || parts.some((part) => Number.isNaN(part))) return null;
  return [parts[0]!, parts[1]!, parts[2]!, parts[3] ?? 1];
}

function css([r, g, b]: Rgba, alpha = 1): string {
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`;
}

function mix(a: Rgba, b: Rgba, amount: number): Rgba {
  return [a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount, a[2] + (b[2] - a[2]) * amount, 1];
}

function luminance([r, g, b]: Rgba): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * The element popups over `node` take their colors from. Containers in the app
 * do not carry the theme's text color, only text does; and a code span or a
 * link tints its text. So: the enclosing prose block of a reply (any prose
 * block of it inside a code block), or the first text inside a chip or card.
 */
export function paletteAnchorOf(node: any): any {
  const element = elementOf(node);
  if (!element) return node;
  const reply = replyOf(element)?.root;
  if (reply) {
    const block = blockOf(element, reply);
    if (block && !isCodeBlock(block) && !block.closest(CODE_BLOCK)) return block;
    const prose = (Array.from(reply.querySelectorAll(BLOCK)) as any[]).find((candidate) => !isCodeBlock(candidate) && !candidate.closest(CODE_BLOCK));
    return prose ?? element;
  }
  return leafTexts(element)[0] ?? element;
}

/** CSS custom properties for popups placed over `anchor`. */
export function paletteFor(anchor: any): Array<[string, string]> {
  const style = window.getComputedStyle(anchor);
  let foreground = parseColor(style.color) ?? [220, 220, 220, 1];
  let background: Rgba | null = null;
  for (let node = anchor; node && !background; node = node.parentElement) {
    const color = parseColor(window.getComputedStyle(node).backgroundColor);
    if (color && color[3] > 0.95) background = color;
  }
  background ??= luminance(foreground) > 0.5 ? [24, 24, 27, 1] : [250, 250, 250, 1];
  const dark = luminance(background) < 0.5;
  // An anchor that does not carry the theme's text color must not make the text unreadable.
  if (Math.abs(luminance(foreground) - luminance(background)) < 0.25) {
    foreground = dark ? [235, 235, 235, 1] : [28, 28, 30, 1];
  }
  const surface = mix(background, foreground, dark ? 0.07 : 0.025);
  return [
    ["--pa-fg", css(foreground)],
    ["--pa-muted", css(foreground, 0.62)],
    ["--pa-faint", css(foreground, 0.42)],
    ["--pa-border", css(foreground, dark ? 0.16 : 0.14)],
    ["--pa-hover", css(foreground, 0.09)],
    ["--pa-bg", css(surface)],
    ["--pa-field", css(background)],
    ["--pa-primary-fg", css(background)],
    ["--pa-danger", dark ? "#f87171" : "#dc2626"],
    ["--pa-shadow", dark ? "0 12px 32px rgba(0, 0, 0, 0.5)" : "0 12px 32px rgba(0, 0, 0, 0.16)"],
    ["--pa-font", style.fontFamily || "system-ui, sans-serif"],
    ["--pa-dir", style.direction === "rtl" ? "rtl" : "ltr"],
  ];
}
