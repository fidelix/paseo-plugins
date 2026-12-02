import { randomUUID } from "node:crypto";
import { defineAgentTool } from "@getpaseo/plugin/server";
import {
  WRAP_UP_METADATA_KEY,
  WRAP_UP_TOOL,
  encodeReceipt,
  wrapUpInputSchema,
  type WrapUpState,
} from "../shared/wrap-up.js";
import {
  DEFAULT_FDX_STAGES,
  buildStageMetadataPatch,
  canOverwriteFdxSource,
  readFdxMetadata,
  type FdxMetadataPatch,
} from "../shared/fdx-contract.js";
import { findWorkspace } from "./context.js";
import { leftoverProblem, readGitState } from "./git.js";

const DONE_STAGE = "post";

/** Moves the workspace to stage `post`, unless the project has no such stage or someone above the agent set it. */
export function wrapUpWorkspacePatch(
  metadata: Readonly<Record<string, unknown>> | undefined,
  at: string,
  stageIds: readonly string[] = DEFAULT_FDX_STAGES.map((stage) => stage.id),
): FdxMetadataPatch {
  const current = readFdxMetadata(metadata);
  if (!stageIds.includes(DONE_STAGE) || !canOverwriteFdxSource(current.stageSource, "agent")) return {};
  return buildStageMetadataPatch({ stageId: DONE_STAGE, detail: null, source: "agent", at });
}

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
    const at = new Date().toISOString();
    const state: WrapUpState = { id, status: "ready", at };
    try {
      await paseo.agents.ref(agent.id).setMetadata({ [WRAP_UP_METADATA_KEY]: state });
    } catch {
      // The card still renders; it just cannot tell an older wrap-up from the latest.
    }
    if (agent.workspaceId) {
      try {
        const workspace = await findWorkspace(paseo, agent.workspaceId);
        const patch = wrapUpWorkspacePatch(workspace?.metadata, at);
        if (Object.keys(patch).length > 0) await paseo.workspaces.ref(agent.workspaceId).setMetadata(patch);
      } catch {
        // The sidebar keeps the old stage; the card itself is unaffected.
      }
    }
    return {
      text: [
        "The user now sees your wrap-up card. End your turn now: no more tool calls. If you must reply, one short line; the card is the recap.",
        encodeReceipt({ id, git: report?.state ?? null }),
      ].join("\n\n"),
    };
  },
});
