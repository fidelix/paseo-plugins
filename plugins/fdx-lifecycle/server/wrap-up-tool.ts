import { randomUUID } from "node:crypto";
import { defineAgentTool } from "@getpaseo/plugin/server";
import {
  WRAP_UP_METADATA_KEY,
  WRAP_UP_TOOL,
  encodeReceipt,
  wrapUpInputSchema,
  type WrapUpState,
} from "../shared/wrap-up.js";
import { leftoverProblem, readGitState } from "./git.js";

export const WRAP_UP_DESCRIPTION = [
  "Close out your work with a summary card the user sees in the conversation.",
  "Call it as your very last action, once everything the user asked for is done end to end and nothing is left that you can do without them.",
  "Before calling, finish housekeeping: commit, and push when the branch tracks a remote; delete scratch files; stop servers or watchers you started; run the checks the task calls for.",
  "The card shows your headline, what got done, a checklist of follow-ups the user can send back to you, and a Done, Archive button.",
  "Do not call it mid-task, to ask a question, or when blocked: ask in a normal message instead.",
  "It refuses while the work tree has uncommitted or unpushed changes, unless you pass leftoverReason.",
  "After it succeeds, end your turn with no further tool calls; the card is the recap.",
].join(" ");

export const WRAP_UP_INSTRUCTIONS = [
  `When you have finished all the work the user asked for, end to end, call the ${WRAP_UP_TOOL} tool as your last action instead of writing a closing summary.`,
  "Do housekeeping first (commit and push, clean up scratch files and processes, run the relevant checks).",
  `Do not call ${WRAP_UP_TOOL} while you are blocked or need an answer from the user.`,
].join(" ");

export const wrapUpTool = defineAgentTool({
  name: WRAP_UP_TOOL,
  title: "Wrap up",
  description: WRAP_UP_DESCRIPTION,
  input: wrapUpInputSchema,
  async execute(input, { agent, paseo, signal }) {
    const report = await readGitState(agent.cwd, signal);
    if (!input.leftoverReason) {
      const problem = leftoverProblem(report, agent.cwd);
      if (problem) return { isError: true, text: problem };
    }
    const id = randomUUID();
    const state: WrapUpState = { id, status: "ready", at: new Date().toISOString() };
    try {
      await paseo.agents.ref(agent.id).setMetadata({ [WRAP_UP_METADATA_KEY]: state });
    } catch {
      // The card still renders; it just cannot tell an older wrap-up from the latest.
    }
    return {
      text: [
        "The user now sees your wrap-up card. End your turn now: no more tool calls. If you must reply, one short line; the card is the recap.",
        encodeReceipt({ id, git: report?.state ?? null }),
      ].join("\n\n"),
    };
  },
});
