import type { PluginClientContext } from "@getpaseo/plugin/client";

type PaseoClient = PluginClientContext["paseo"];

/**
 * Builds a concise prompt that triggers a grill round in the exact format FDX Grill
 * turns into interactive cards, while respecting existing numbering and conversation language.
 */
export function buildGrillPrompt(rawTopic?: string): string {
  const topic = rawTopic?.trim() ?? "";
  const intro = topic
    ? `Open a grill round focused on: ${topic}.`
    : "Open a grill round for the remaining open decisions in this task.";

  return [
    intro,
    "Reply in the conversation's language and continue numbering from the last Q<n> in this thread (or start at Q1).",
    "Format each question as:",
    "",
    "❓ **Q<n> - Short title**: concise context",
    "- (A) Option A (only when there are discrete choices)",
    "- (B) Option B",
    "➡️ Concrete recommendation and brief rationale.",
  ].join("\n");
}

/**
 * Sends a grill prompt to an agent, queueing behind an active turn when supported.
 */
export async function sendGrillPrompt(
  paseo: PaseoClient,
  agentId: string,
  agentStatus: string | undefined,
  rawTopic?: string,
): Promise<void> {
  const prompt = buildGrillPrompt(rawTopic);
  const agentRef = paseo.agents.ref(agentId);
  if (agentStatus === "running") {
    try {
      await agentRef.send(prompt, { activeTurnBehavior: "queue" });
      return;
    } catch {
      // Older hosts may reject activeTurnBehavior; fall through to standard send.
    }
  }
  await agentRef.send(prompt);
}
