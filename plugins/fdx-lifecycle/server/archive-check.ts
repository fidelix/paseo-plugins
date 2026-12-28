import type { PluginArchiveWarning, PluginHookContext } from "@getpaseo/plugin/server";
import { readWrapUpState } from "../shared/wrap-up.js";

interface AgentEntry {
  title?: string | null;
  background?: boolean;
  archivedAt?: string | null;
  metadata?: Readonly<Record<string, unknown>>;
}

/**
 * Follow-ups the user sent from a wrap-up card that no later wrap-up closed. Agents that never wrapped
 * up are left out: most workspaces have some, and a warning on each would only teach people to skip it.
 */
export function openFollowUpWarnings(agents: readonly AgentEntry[]): PluginArchiveWarning[] {
  return agents
    .filter((agent) => !agent.background && !agent.archivedAt && readWrapUpState(agent.metadata)?.status === "continued")
    .map((agent) => ({
      code: "follow_ups.open",
      message: `"${agent.title?.trim() || "Untitled agent"}" has not finished the follow-ups you asked for.`,
    }));
}

/** A failed read returns no warning: it must not stand in the way of archiving. */
export async function checkOpenFollowUps(paseo: PluginHookContext["paseo"], workspaceId: string): Promise<PluginArchiveWarning[]> {
  try {
    const list = await paseo.agents.list({ filter: { workspaceId }, page: { limit: 200 } });
    const agents = list.entries.map((entry) => entry.agent);
    return openFollowUpWarnings(agents.filter((agent) => agent.workspaceId === workspaceId));
  } catch {
    return [];
  }
}
