import type { PluginHookContext, PluginHookPayload } from "@getpaseo/plugin/server";
import {
  GRILL_ACTIVE_METADATA_KEY,
  GRILL_SUBMITTED_METADATA_KEY,
  readActiveGrill,
  readSubmittedRound,
  type ActiveGrillMeta,
  type SubmittedRoundMeta,
} from "../shared/contract";
import { parseGrillMessage } from "../shared/parser";

function extractTurnAssistantText(
  entries: readonly { readonly turnId?: string | null; readonly item: { readonly type: string; readonly text?: string; readonly messageId?: string } }[],
  turnId: string,
): { text: string; messageId?: string } | null {
  const turnEntries = entries.filter((entry) => entry.turnId === turnId);
  if (turnEntries.length === 0) return null;

  // Inspect assistant messages after the last user message in this turn.
  let lastUserIdx = -1;
  for (let i = turnEntries.length - 1; i >= 0; i--) {
    if (turnEntries[i].item.type === "user_message") {
      lastUserIdx = i;
      break;
    }
  }
  const assistantMessages = turnEntries
    .slice(lastUserIdx + 1)
    .map((entry) => entry.item)
    .filter((item): item is { type: "assistant_message"; text: string; messageId?: string } => item.type === "assistant_message" && typeof item.text === "string");

  if (assistantMessages.length === 0) return null;
  // Prefer the last assistant message that parses as a grill round, else concatenate.
  for (let i = assistantMessages.length - 1; i >= 0; i--) {
    const candidate = assistantMessages[i];
    if (parseGrillMessage(candidate.text, { messageId: candidate.messageId })) {
      return { text: candidate.text, messageId: candidate.messageId };
    }
  }
  return {
    text: assistantMessages.map((m) => m.text).join("\n\n"),
    messageId: assistantMessages[assistantMessages.length - 1]?.messageId,
  };
}

export async function handleTurnBefore(
  event: PluginHookPayload<"agent.turn.before">,
  { paseo }: PluginHookContext,
): Promise<void> {
  if (event.agent.background) return;
  const active = readActiveGrill(event.agent.metadata);
  if (!active) return;

  const existing = readSubmittedRound(event.agent.metadata, active.roundId);
  const rawSubmitted = event.agent.metadata[GRILL_SUBMITTED_METADATA_KEY];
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

  // Keep only the 20 most recent round records to keep metadata tiny.
  const keys = Object.keys(submittedMap);
  if (keys.length > 20) {
    keys.sort((a, b) => (submittedMap[a]?.at ?? "").localeCompare(submittedMap[b]?.at ?? ""));
    for (const stale of keys.slice(0, keys.length - 20)) {
      delete submittedMap[stale];
    }
  }

  try {
    await paseo.agents.ref(event.agent.id).setMetadata({
      [GRILL_ACTIVE_METADATA_KEY]: null,
      [GRILL_SUBMITTED_METADATA_KEY]: submittedMap as unknown as Record<string, { status: string; at: string }>,
    });
  } catch {
    // Non-fatal: client also tracks local submission state.
  }
}

export async function handleTurnAfter(
  event: PluginHookPayload<"agent.turn.after">,
  { paseo }: PluginHookContext,
): Promise<void> {
  if (event.agent.background || event.outcome.kind !== "completed" || !event.turnId) return;

  try {
    const agent = paseo.agents.ref(event.agent.id);
    const page = await agent.timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
    const latest = extractTurnAssistantText(page.entries, event.turnId);
    if (!latest) return;

    const parsed = parseGrillMessage(latest.text, { messageId: latest.messageId });
    if (!parsed) return;

    const meta: ActiveGrillMeta = {
      roundId: parsed.roundId,
      questionCount: parsed.questions.length,
      at: new Date().toISOString(),
    };
    await agent.setMetadata({
      [GRILL_ACTIVE_METADATA_KEY]: { ...meta },
    });
  } catch {
    // Best effort: client still renders the interactive card directly from timeline text.
  }
}
