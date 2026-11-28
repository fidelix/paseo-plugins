import { z } from "zod";
import { defineSyncedSettings, syncStamp } from "./synced-settings";

/** What an agent wants from the person: a reply ("question", "action", "offer"), an approval, or attention after a failure. */
export type NeedKind = "permission" | "question" | "action" | "offer" | "failed";
export type Verdict = "question" | "action" | "offer" | "none";

/**
 * Dismissed entries by agent ref key, each tied to the fingerprint of what was dismissed, so the agent
 * comes back when it says something new. Synced, so a dismissal on one device clears it on the others.
 */
export const dismissalSettings = defineSyncedSettings({
  id: "needs-you-dismissals",
  version: 1,
  schema: z.object({
    dismissed: z.record(z.string(), z.object({ print: z.string(), at: z.number() })).default({}),
    updatedAt: syncStamp,
  }),
});

export type Dismissals = z.output<typeof dismissalSettings.device.schema>;

const MAX_DISMISSALS = 300;

export function addDismissal(doc: Dismissals, key: string, print: string, at: number): Dismissals {
  const entries = Object.entries({ ...doc.dismissed, [key]: { print, at } });
  entries.sort(([, a], [, b]) => b.at - a.at);
  return { ...doc, dismissed: Object.fromEntries(entries.slice(0, MAX_DISMISSALS)) };
}

// Agents put what they want from the person at the end of a reply, so only the closing paragraph is
// read. A question quoted from an error, a table header or an aside earlier in the reply is not an ask.

const CODE_BLOCK = /```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g;

/** What a person reads as prose. Punctuation in code, links, quotes, tables and headings says nothing. */
export function readable(text: string): string {
  return text
    .replace(CODE_BLOCK, "\n")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/!?\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\bhttps?:\/\/\S+/g, " ")
    .replace(/^\s*(?:>|#{1,6}\s|\|).*$/gm, "")
    .replace(/"[^"\n]*"|“[^”\n]*”|«[^»\n]*»|\([^()\n]*\)/g, " ")
    .trim();
}

/** Words a closing paragraph needs before the one above it stops being part of the ask. */
const SHORT_CLOSING_WORDS = 12;

/** The reply's last paragraph, plus the one above when the last is only a short sign-off. */
export function closing(text: string): string {
  const blocks = readable(text)
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  const last = blocks.at(-1) ?? "";
  if (blocks.length < 2 || last.split(/\s+/).length >= SHORT_CLOSING_WORDS) return last;
  return `${blocks.at(-2)}\n${last}`;
}

const APOSTROPHE = "['’]";

const ACTION = new RegExp(
  [
    "\\blet me know\\b",
    "\\btell me\\b",
    `\\bonce you(?:${APOSTROPHE}ve| have)?\\b`,
    "\\bi need (?:your|you|the|that|a|an)\\b",
    `\\bi${APOSTROPHE}ll need\\b`,
    "\\bwaiting (?:on|for) you\\b",
    "\\bneeds? your\\b",
    "\\byour (?:call|decision|answer|input|approval|go-ahead)\\b",
    "\\bplease (?:confirm|run|provide|share|send|check|approve|review|paste|add|set|restart)\\b",
    `\\b(?:when|whenever) you${APOSTROPHE}re ready\\b`,
    `\\byou(?:${APOSTROPHE}ll| will)? need to\\b`,
    "\\bme (?:avis[ae]|diga|fala|confirm[ae])\\b",
    "\\bpreciso (?:que voc[eê]|da sua|do seu|de voc[eê])",
    "\\b(?:sua|tua) (?:decis[aã]o|resposta|aprova[cç][aã]o|escolha)\\b",
    "\\bpor favor,? (?:confirm|rod|envi|mand|verifiqu|aprov|revis|col)",
    "\\bav[ií]same\\b",
    "\\bnecesito (?:que|tu)\\b",
  ].join("|"),
  "i",
);

const OFFER = new RegExp(
  [
    `\\bif you(?:${APOSTROPHE}d| would)? (?:want|like|prefer)\\b`,
    "\\bhappy to\\b",
    "\\bi can (?:also )?[^.\\n]{0,60}\\bif you\\b",
    "\\bwant me to\\b",
    "\\bshould i\\b",
    "\\bse (?:voc[eê] )?quiser\\b",
    "\\bquer que eu\\b",
    "\\bposso (?:tamb[eé]m )?[^.\\n]{0,60}\\bse (?:voc[eê] )?quiser\\b",
    "\\bsi quieres\\b",
    "\\bquieres que\\b",
  ].join("|"),
  "i",
);

/** A sentence that ends in a question mark, not one buried mid-sentence. */
const QUESTION = /\?(?:\s|$)/;
/** A question earlier in the paragraph, answered by the sentences after it, is rhetorical. */
const ASKING_SENTENCES = 2;

function lastSentences(paragraph: string): string {
  return paragraph.split(/(?<=[.!?…])\s+/).slice(-ASKING_SENTENCES).join(" ");
}

export function ruleVerdict(text: string): Verdict {
  const body = closing(text);
  if (QUESTION.test(lastSentences(body))) return "question";
  if (ACTION.test(body)) return "action";
  if (OFFER.test(body)) return "offer";
  return "none";
}

/** A line as it reads with the markdown taken off. */
function plain(line: string): string {
  return line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/^\s*[-*+]\s+/, "")
    .trim();
}

/**
 * The lines that ask for something, or the last line when none clearly does. An early rhetorical
 * question should not win over the real ask at the end; a list of questions shows from its first item.
 */
export function excerpt(text: string, max = 240): string {
  const lines = text
    .replace(CODE_BLOCK, "\n")
    .split("\n")
    .map((raw) => ({ raw, body: readable(raw) }))
    .filter((line) => line.body);
  const asks = lines.filter(({ body }) => QUESTION.test(body) || ACTION.test(body) || OFFER.test(body));
  const chosen = asks.length ? asks.slice(-3).slice(0, 2) : lines.slice(-1);
  const joined = chosen.map(({ raw }) => plain(raw)).join(" ");
  return joined.length > max ? `${joined.slice(0, max - 1).trimEnd()}…` : joined;
}

/** A short stable id for a text, so a dismissal is tied to that exact message. */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${text.length}-${(hash >>> 0).toString(36)}`;
}
