import type { PluginHookContext, PluginNotifications } from "@getpaseo/plugin/server";
import { readActiveGrill, readSubmittedRound } from "../shared/contract";

/** How long a main agent's round may sit unanswered before the one reminder. */
export const REMINDER_DELAY_MS = 10 * 60 * 1000;

interface RoundAgent {
  readonly id: string;
  readonly title: string | null;
  readonly parentAgentId: string | null;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();

/**
 * Tells the user a round is waiting. Paseo already says "Agent finished" for a main agent, so that one
 * only gets a reminder later. It says nothing for a sub-agent, so that one is announced at once.
 */
export function announceRound(
  agent: RoundAgent,
  round: { readonly roundId: string; readonly questionCount: number },
  paseo: PluginHookContext["paseo"],
  notifications: PluginNotifications | undefined,
  delayMs = REMINDER_DELAY_MS,
): void {
  if (!notifications) return;
  cancelReminder(agent.id);
  const send = async () => {
    try {
      await notifications.send({
        title: agent.title?.trim() || "FDX Grill",
        body: round.questionCount === 1 ? "1 question is waiting for you." : `${round.questionCount} questions are waiting for you.`,
        key: `grill:${round.roundId}`,
        open: { type: "agent", agentId: agent.id },
      });
    } catch (error) {
      console.error("[fdx-grill] Failed to notify about a grill round:", error);
    }
  };
  if (agent.parentAgentId) {
    void send();
    return;
  }
  const timer = setTimeout(async () => {
    timers.delete(agent.id);
    if (await stillWaiting(agent.id, round.roundId, paseo)) await send();
  }, delayMs);
  timer.unref?.();
  timers.set(agent.id, timer);
}

/** False when the state cannot be read: a missing reminder is better than a wrong one. */
async function stillWaiting(agentId: string, roundId: string, paseo: PluginHookContext["paseo"]): Promise<boolean> {
  try {
    const agent = (await paseo.agents.ref(agentId).refresh())?.agent;
    if (!agent || agent.archivedAt || agent.status !== "idle") return false;
    return readActiveGrill(agent.metadata)?.roundId === roundId && !readSubmittedRound(agent.metadata, roundId);
  } catch {
    return false;
  }
}

function cancelReminder(agentId: string): void {
  clearTimeout(timers.get(agentId));
  timers.delete(agentId);
}

export function cancelReminders(): void {
  for (const agentId of [...timers.keys()]) cancelReminder(agentId);
}
