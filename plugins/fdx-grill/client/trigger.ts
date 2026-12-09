import type { PluginClientContext } from "@getpaseo/plugin/client";
import { GRILL_TOOL } from "../shared/contract";

type PaseoClient = PluginClientContext["paseo"];

/**
 * Builds a concise prompt that triggers a grill round using the `grill_round` tool directly.
 */
export function buildGrillPrompt(rawTopic?: string): string {
  const topic = rawTopic?.trim() ?? "";
  const intro = topic
    ? `Start a grill round focused on: ${topic}.`
    : "Start a grill round for the remaining open decisions in this task.";

  return [
    intro,
    `Call the \`${GRILL_TOOL}\` tool to present the questions (do not write the questions as Markdown prose).`,
    "Match the conversation language, continue numbering from earlier Q<n> questions (or start at Q1), put discrete choices in `options`, and include a concrete `recommendation` for every question.",
  ].join(" ");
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
