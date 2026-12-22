import type { RpcInput, RpcOutput } from "@getpaseo/plugin";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { CHIP_URL, type reportFocusRpc, type searchRpc } from "../shared/contracts";
import { chipTitle, formatForAgent, plainText } from "../shared/format";
import { asQuote, paragraphKey, splitParagraphs, withoutPaseoMarkup } from "../shared/paragraphs";

/*
 * The attachment picker: paragraphs of earlier replies, searched by text.
 *
 * Paseo sends only the query, so the daemon cannot tell which chat opened the
 * picker. Desktop clients report the agent on screen; that report only ranks
 * results, because several clients share this daemon. Every result names its
 * chat in the subtitle.
 */

const FOCUS_TTL_MS = 5 * 60_000;
const RECENT_AGENTS = 3;
const TIMELINE_LIMIT = 200;
/** Enough recent entries to fill the picker when nothing is typed. */
const RECENT_LIMIT = 60;
const MAX_RESULTS = 20;
/** Chips from the picker carry no number; this mark fills the subtitle slot. */
export const PICKER_IDENTIFIER = "¶";

let focus: { agentId: string; at: number } | null = null;

export function reportFocus({ agentId }: RpcInput<typeof reportFocusRpc>): RpcOutput<typeof reportFocusRpc> {
  focus = agentId ? { agentId, at: Date.now() } : null;
  return { ok: true };
}

export async function search(
  { query }: RpcInput<typeof searchRpc>,
  { paseo }: PluginHandlerContext,
): Promise<RpcOutput<typeof searchRpc>> {
  const needle = query.trim().toLowerCase();
  const agents = await candidateAgents(paseo);
  // An empty query shows only the first chat that has replies, so read chats one at a
  // time and stop there. A search reads every candidate at once.
  const pages = needle
    ? await Promise.all(agents.map((agent) => replyParagraphs(paseo, agent.id, TIMELINE_LIMIT).catch(() => [])))
    : await firstWithParagraphs(paseo, agents);
  const items: RpcOutput<typeof searchRpc>["items"] = [];

  for (const [index, agent] of agents.entries()) {
    for (const paragraph of pages[index] ?? []) {
      const plain = plainText(paragraph);
      if (!plain.trim()) continue;
      // Match what the reader saw as well as the Markdown source.
      if (needle && !plain.toLowerCase().includes(needle) && !paragraph.toLowerCase().includes(needle)) continue;
      const id = `p-${agent.id}-${paragraphKey(paragraph)}`;
      if (items.some((item) => item.id === id)) continue;
      items.push({
        id,
        identifier: PICKER_IDENTIFIER,
        title: chipTitle(plain, 60),
        ...(agent.title ? { subtitle: agent.title } : {}),
        url: CHIP_URL,
        text: formatForAgent({ number: null, ...asQuote(paragraph), comment: "" }),
        resourceType: "annotation",
      });
      if (items.length >= MAX_RESULTS) return { items };
    }
    // An empty query shows only the chat on screen, or the most recent one.
    if (!needle && items.length > 0) break;
  }
  return { items };
}

type Paseo = PluginHandlerContext["paseo"];

async function candidateAgents(paseo: Paseo): Promise<Array<{ id: string; title: string }>> {
  let recent: Array<{ id: string; title: string }> = [];
  try {
    const list = await paseo.agents.list({
      sort: [{ key: "updated_at", direction: "desc" }],
      page: { limit: RECENT_AGENTS + 1 },
    });
    recent = list.entries.map((entry) => ({ id: entry.agent.id, title: entry.agent.title ?? "" }));
  } catch {
    // Listing failed; the chat on screen can still be searched.
  }
  const hinted = focus && Date.now() - focus.at < FOCUS_TTL_MS ? focus.agentId : null;
  if (!hinted) return recent.slice(0, RECENT_AGENTS);
  const own = recent.find((agent) => agent.id === hinted) ?? { id: hinted, title: "" };
  return [own, ...recent.filter((agent) => agent.id !== hinted)].slice(0, RECENT_AGENTS + 1);
}

/** One page per agent, empty until the first agent whose recent replies have paragraphs. */
async function firstWithParagraphs(paseo: Paseo, agents: ReadonlyArray<{ id: string }>): Promise<string[][]> {
  const pages: string[][] = [];
  for (const [index, agent] of agents.entries()) {
    let paragraphs = await replyParagraphs(paseo, agent.id, RECENT_LIMIT).catch(() => []);
    // The chat on screen comes first. A run of tool calls can push its replies past the
    // recent window, so look further back before moving on to another chat.
    if (index === 0 && !paragraphs.some((paragraph) => plainText(paragraph).trim())) {
      paragraphs = await replyParagraphs(paseo, agent.id, TIMELINE_LIMIT).catch(() => []);
    }
    pages.push(paragraphs);
    if (paragraphs.some((paragraph) => plainText(paragraph).trim())) break;
  }
  return pages;
}

/** Paragraphs of the agent's replies, newest first. */
async function replyParagraphs(paseo: Paseo, agentId: string, limit: number): Promise<string[]> {
  const page = await paseo.agents.ref(agentId).timeline.refetch({
    direction: "tail",
    limit,
    projection: "projected",
  });
  const replies: string[] = [];
  for (const entry of page.entries) {
    if (entry.item.type !== "assistant_message") continue;
    const text = withoutPaseoMarkup(entry.item.text);
    if (text.trim()) replies.push(text);
  }
  return replies.reverse().flatMap((reply) => splitParagraphs(reply).reverse());
}
