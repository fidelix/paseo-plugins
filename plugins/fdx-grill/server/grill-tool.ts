import { randomUUID } from "node:crypto";
import { defineAgentTool } from "@getpaseo/plugin/server";
import {
  GRILL_ACTIVE_METADATA_KEY,
  GRILL_SUBMITTED_METADATA_KEY,
  GRILL_TOOL,
  encodeGrillReceipt,
  grillRoundInputSchema,
  readActiveGrill,
  readSubmittedRound,
  type ActiveGrillMeta,
  type SubmittedRoundMeta,
} from "../shared/contract";

/**
 * Injected into interactive agents via `agent.open.before`.
 * Strong, explicit boundary: ONLY use `grill_round` when grilling, and when grilling ALWAYS use it
 * instead of Markdown prose (even if a grilling skill gives a Markdown example).
 */
export const GRILL_SYSTEM_PROMPT = `GRILL ROUNDS (\`${GRILL_TOOL}\` tool):
- ONLY call \`${GRILL_TOOL}\` when you are actively grilling the user (a grilling session, \`grilling\` skill round, \`/grill\`, or a structured round of numbered Q1/Q2/... design-tree decisions with recommendations).
- NEVER call \`${GRILL_TOOL}\` for normal conversation, casual follow-ups, quick single clarifying questions, or status reports.
- Whenever you ARE presenting a grill round, you MUST call \`${GRILL_TOOL}\` instead of writing \`❓ Q1 / ➡️\` questions in Markdown prose — even if a grilling skill shows a Markdown template.
- After \`${GRILL_TOOL}\` succeeds, do NOT repeat the questions, options, or recommendations in your assistant text; stop and wait for the user's answers.`;

export const GRILL_TOOL_DESCRIPTION = `Renders an interactive grill round card in Paseo so the user can check off agreed recommendations, pick options, type inline notes, and send compact answers back.

WHEN TO CALL:
- ONLY when actively grilling the user (grilling skill, /grill, or structured numbered Q1/Q2/... design-tree decision rounds with recommendations).
- NEVER for normal chat, casual follow-ups, quick single clarifications, or status updates.

RULES:
- Use this tool INSTEAD of writing grill questions as Markdown prose, even if a skill template shows \`❓ Q1 / ➡️\`.
- Continue numbering from earlier Q<n> questions in the thread (or start at Q1).
- Put discrete choices into \`options\` (\`A\`, \`B\`, \`C\`, ...) and set \`recommendedOption\` when recommending a single choice.
- After this tool succeeds, do NOT repeat the questions, options, or recommendations in prose — wait for the user's answers.`;

export const grillRoundTool = defineAgentTool({
  name: GRILL_TOOL,
  title: "Present grill round",
  description: GRILL_TOOL_DESCRIPTION,
  // Paseo with getpaseo/paseo#11802 keeps the tool eagerly loaded on Claude; older hosts ignore it.
  ...({ alwaysLoad: true } as object),
  input: grillRoundInputSchema,
  async execute(input, { agent, paseo }) {
    const roundId = randomUUID();
    const at = new Date().toISOString();

    const prevActive = readActiveGrill(agent.metadata);
    const rawSubmitted = agent.metadata[GRILL_SUBMITTED_METADATA_KEY];
    const submittedMap: Record<string, SubmittedRoundMeta> =
      rawSubmitted && typeof rawSubmitted === "object" && !Array.isArray(rawSubmitted)
        ? { ...(rawSubmitted as unknown as Record<string, SubmittedRoundMeta>) }
        : {};

    if (prevActive && !readSubmittedRound(agent.metadata, prevActive.roundId)) {
      submittedMap[prevActive.roundId] = {
        status: "superseded",
        at,
        totalCount: prevActive.questionCount,
      };
    }

    const keys = Object.keys(submittedMap);
    if (keys.length > 20) {
      keys.sort((a, b) => (submittedMap[a]?.at ?? "").localeCompare(submittedMap[b]?.at ?? ""));
      for (const stale of keys.slice(0, keys.length - 20)) {
        delete submittedMap[stale];
      }
    }

    const nextActive: ActiveGrillMeta = {
      roundId,
      questionCount: input.questions.length,
      at,
    };

    try {
      await paseo.agents.ref(agent.id).setMetadata({
        [GRILL_ACTIVE_METADATA_KEY]: { ...nextActive },
        ...(Object.keys(submittedMap).length > 0
          ? { [GRILL_SUBMITTED_METADATA_KEY]: submittedMap as unknown as Record<string, { status: string; at: string }> }
          : {}),
      });
    } catch {
      // Non-fatal: the card still renders directly from the tool call and receipt.
    }

    return {
      text: [
        `Grill round card shown (${input.questions.length} question${input.questions.length === 1 ? "" : "s"}). Stop here and wait for the user's answers — do not repeat the questions, options, or recommendations in prose.`,
        encodeGrillReceipt({ roundId, at }),
      ].join("\n\n"),
    };
  },
});
