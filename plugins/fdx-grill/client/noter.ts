/*
 * Cooperation with FDX Noter. Neither plugin needs the other: without Noter there
 * are no notes to take. `annotatable.ts` marks the text it can quote.
 */

export interface NoterNotes {
  attachments: NonNullable<SendOptions["attachments"]>;
  /** Puts the notes back in the composer. */
  restore(): void;
}

interface NoterBridge {
  /** Takes the agent's pending notes out of the composer and ties them to `messageId`. */
  take(agentId: string, messageId: string): NoterNotes | null;
}

interface SendOptions {
  messageId?: string;
  attachments?: Array<{ type: "text"; mimeType: "text/plain"; text: string; title?: string | null }>;
}

interface AgentSender {
  send(text: string, options?: SendOptions): Promise<void>;
}

/** Sends past the composer, taking along the notes Noter has waiting there. */
export async function sendWithNotes(agent: AgentSender, agentId: string, text: string): Promise<void> {
  const bridge = (globalThis as { __fdxNoterBridge_v1?: NoterBridge }).__fdxNoterBridge_v1;
  const messageId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
  let notes: NoterNotes | null = null;
  try {
    notes = bridge?.take(agentId, messageId) ?? null;
  } catch {
    // A broken Noter must not block the answers.
  }
  if (!notes) return agent.send(text);
  try {
    await agent.send(text, { messageId, attachments: notes.attachments });
  } catch (error) {
    notes.restore();
    throw error;
  }
}
