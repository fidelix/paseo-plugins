import type { PluginHookContext, PluginHookPayload } from "@getpaseo/plugin/server";
import {
  GRILL_ACTIVE_METADATA_KEY,
  GRILL_SUBMITTED_METADATA_KEY,
  readActiveGrill,
  readSubmittedRound,
  type SubmittedRoundMeta,
} from "../shared/contract";

/**
 * When the user sends a new turn while a grill round is active (and hasn't already been marked
 * `submitted` by the card), retire the active grill card as `superseded` so older rounds collapse.
 */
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
      [GRILL_ACTIVE_METADATA_KEY]: null,
      [GRILL_SUBMITTED_METADATA_KEY]: submittedMap as unknown as Record<string, { status: string; at: string }>,
    });
  } catch {
    // Non-fatal: client also tracks local submission state.
  }
}
