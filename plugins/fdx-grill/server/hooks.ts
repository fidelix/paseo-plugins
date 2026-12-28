import type { PluginHookContext, PluginHookPayload, PluginNotifications } from "@getpaseo/plugin/server";
import {
  GRILL_ACTIVE_METADATA_KEY,
  GRILL_CARD_KIND,
  GRILL_CARD_VERSION,
  GRILL_SUBMITTED_METADATA_KEY,
  buildGrillCardFromTool,
  findGrillReceipt,
  grillTimelineItemId,
  isGrillToolName,
  prepareGrillCardForTimeline,
  readActiveGrill,
  readSubmittedRound,
  type GrillCardData,
  type SubmittedRoundMeta,
} from "../shared/contract";
import {
  drainPendingGrillCards,
  isRoundAppended,
  markRoundAppended,
} from "./grill-tool";
import { announceRound } from "./reminder";

/** Waits between reads of the timeline: the hook fires just before the turn's prompt is stored. */
const PROMPT_READ_DELAYS_MS = [0, 100, 400, 1500, 4000];

/** Paseo stores prompts from other agents, schedules and pull request updates as these tool calls. */
const SYNTHETIC_PROMPT = /^paseo-(?:agent-message|change-request|system):/;

/** Whether a person started this turn. An unknown origin counts as no: it must not close a round. */
async function startedByUser(
  agentId: string,
  turnId: string | null,
  paseo: PluginHookContext["paseo"],
  delays: readonly number[],
): Promise<boolean> {
  if (!turnId) return false;
  for (const delay of delays) {
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    try {
      const page = await paseo.agents.ref(agentId).timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
      const items = (page?.entries ?? []).filter((entry) => entry.turnId === turnId).map((entry) => entry.item);
      if (items.some((item) => item.type === "user_message")) return true;
      if (items.some((item) => item.type === "tool_call" && SYNTHETIC_PROMPT.test(item.callId))) return false;
    } catch {
      // Try again: the next read may succeed.
    }
  }
  return false;
}

/**
 * When the user sends a new turn while a grill round is active (and hasn't already been marked
 * `submitted` by the card), retire the active grill card as `superseded` so older rounds collapse.
 * Turns started by Paseo or another agent leave the round open: the user may be halfway through it.
 */
export async function handleTurnBefore(
  event: PluginHookPayload<"agent.turn.before">,
  { paseo }: PluginHookContext,
  delays: readonly number[] = PROMPT_READ_DELAYS_MS,
): Promise<void> {
  if (event.agent.background) return;
  const active = readActiveGrill(event.agent.metadata);
  if (!active) return;
  if (!(await startedByUser(event.agent.id, event.turnId, paseo, delays))) return;

  // The card may have recorded its answers, or a new round may have opened, while we waited.
  let metadata: Readonly<Record<string, unknown>> = event.agent.metadata;
  try {
    metadata = (await paseo.agents.ref(event.agent.id).refresh())?.agent.metadata ?? metadata;
  } catch {
    // Fall back to the metadata the hook received.
  }
  const current = readActiveGrill(metadata);
  const existing = readSubmittedRound(metadata, active.roundId);
  const rawSubmitted = metadata[GRILL_SUBMITTED_METADATA_KEY];
  const submittedMap: Record<string, SubmittedRoundMeta> =
    rawSubmitted && typeof rawSubmitted === "object" && !Array.isArray(rawSubmitted)
      ? { ...(rawSubmitted as unknown as Record<string, SubmittedRoundMeta>) }
      : {};

  if (!existing) {
    submittedMap[active.roundId] = {
      status: "superseded",
      at: new Date().toISOString(),
      totalCount: active.questionCount,
    };
  }

  // Keep only the 20 most recent round records to keep metadata small.
  const keys = Object.keys(submittedMap);
  if (keys.length > 20) {
    keys.sort((a, b) => (submittedMap[a]?.at ?? "").localeCompare(submittedMap[b]?.at ?? ""));
    for (const stale of keys.slice(0, keys.length - 20)) {
      delete submittedMap[stale];
    }
  }

  try {
    await paseo.agents.ref(event.agent.id).setMetadata({
      ...(!current || current.roundId === active.roundId ? { [GRILL_ACTIVE_METADATA_KEY]: null } : {}),
      [GRILL_SUBMITTED_METADATA_KEY]: submittedMap as unknown as Record<string, { status: string; at: string }>,
    });
  } catch {
    // Non-fatal: client also tracks local submission state.
  }
}

/**
 * Recovery fallback when the plugin server reloaded mid-turn (losing the in-memory pending queue):
 * inspects the last turn's timeline for an active `grill_round` tool call whose card was not yet appended.
 */
async function recoverPendingCardsFromTimeline(
  agentId: string,
  expectedRoundId: string,
  turnId: string | null,
  paseo: PluginHookContext["paseo"],
): Promise<GrillCardData[]> {
  try {
    const page = await paseo.agents
      .ref(agentId)
      .timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
    const entries = page?.entries ?? [];

    const alreadyAppended = new Set<string>();
    for (const entry of entries) {
      const item = entry.item;
      if (item.type === "plugin" && item.kind === GRILL_CARD_KIND) {
        const data = item.data as { roundId?: unknown } | null | undefined;
        if (typeof data?.roundId === "string") alreadyAppended.add(data.roundId);
      }
    }
    if (alreadyAppended.has(expectedRoundId)) {
      markRoundAppended(expectedRoundId);
      return [];
    }

    const recovered: GrillCardData[] = [];
    for (const entry of entries) {
      if (turnId && entry.turnId && entry.turnId !== turnId) continue;
      const item = entry.item;
      if (item.type !== "tool_call" || item.status !== "completed" || !isGrillToolName(item.name)) {
        continue;
      }
      const detail = (item.detail ?? {}) as { input?: unknown; output?: unknown };
      const receipt = findGrillReceipt(detail.output ?? (item as { output?: unknown }).output) ?? findGrillReceipt(item);
      if (!receipt || receipt.roundId !== expectedRoundId || alreadyAppended.has(receipt.roundId)) {
        continue;
      }
      const card = buildGrillCardFromTool(detail.input ?? (item as { input?: unknown }).input, receipt);
      if (card) recovered.push(card);
    }
    return recovered;
  } catch {
    return [];
  }
}

/**
 * Appends queued `grill_round` cards to the agent's timeline AFTER the turn completes.
 * Because this runs after the final `assistant_message`, Paseo's default `collapseTurns`
 * display mode keeps the card visible outside the collapsed tool-calls summary.
 */
export async function handleTurnAfter(
  event: PluginHookPayload<"agent.turn.after">,
  { paseo }: PluginHookContext,
  notifications?: PluginNotifications,
): Promise<void> {
  if (event.agent.background) return;

  let cards = drainPendingGrillCards(event.agent.id);
  if (cards.length === 0) {
    const active = readActiveGrill(event.agent.metadata);
    if (active && !isRoundAppended(active.roundId)) {
      cards = await recoverPendingCardsFromTimeline(event.agent.id, active.roundId, event.turnId, paseo);
    }
  }

  for (const card of cards) {
    if (isRoundAppended(card.roundId)) continue;
    try {
      await paseo.agents.ref(event.agent.id).timeline.append({
        type: "plugin",
        id: grillTimelineItemId(card.roundId),
        kind: GRILL_CARD_KIND,
        version: GRILL_CARD_VERSION,
        data: prepareGrillCardForTimeline(card),
      });
      markRoundAppended(card.roundId);
      announceRound(event.agent, { roundId: card.roundId, questionCount: card.questions.length }, paseo, notifications);
    } catch (error) {
      console.error("[fdx-grill] Failed to append grill round card:", error);
    }
  }
}
