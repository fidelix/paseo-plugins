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
import { excludeBaseline, leftoverProblem, readGitState, repoRoot, type GitBaseline } from "./git.js";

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

/** When to reach for wrap_up. Heads the description and is the Claude pointer, so both say the same. */
export const WRAP_UP_WHEN = `${WRAP_UP_TOOL} closes a task with a summary card. When nothing is left to do on the scope you were given (no question, offer, or open PR, MR or ticket waiting on the user or you; a state the user would think is ready to archive), call it as your final action.`;

export const WRAP_UP_DESCRIPTION = `${WRAP_UP_WHEN}

The task meets its definition of done when:
- every requested change is delivered and verified
- your changes are committed, and pushed if the branch tracks a remote, in every repo you touched
- nothing waits on the user or you

Anything short of that, skip this tool. The card has a Done, Archive button.`;

/** Claude Code shows deferred tools by name only, so its agents get the same trigger in the system prompt. */
/**
 * Claude Code shows deferred tools by name only. Agents skip a tool they must search for first, so
 * the pointer names that step. Drop it once Paseo ships per-tool alwaysLoad (getpaseo/paseo#11802).
 */
export const WRAP_UP_POINTER = WRAP_UP_WHEN.replace(
  "call it as your final action.",
  `load ${WRAP_UP_TOOL} and call it as your final action.`,
);

/** Agent metadata key holding the git state the agent started from. */
export const GIT_BASELINE_KEY = "fdxLifecycle.gitBaseline";

function readBaseline(metadata: Readonly<Record<string, unknown>>): GitBaseline | null {
  const value = metadata[GIT_BASELINE_KEY] as Partial<GitBaseline> | undefined;
  if (!value || typeof value.root !== "string" || !Array.isArray(value.dirty)) return null;
  return { root: value.root, head: typeof value.head === "string" ? value.head : null, dirty: value.dirty.map(String) };
}

export function wrapUpToolFor(isStageTrackingEnabled: () => boolean | Promise<boolean> = () => true) {
  return defineAgentTool({
  name: WRAP_UP_TOOL,
  title: "Wrap up",
  description: WRAP_UP_DESCRIPTION,
  // Paseo with getpaseo/paseo#11802 keeps the tool loaded on Claude; older hosts ignore it.
  ...({ alwaysLoad: true } as object),
  input: wrapUpInputSchema,
  async execute(input, { agent, paseo, signal }) {
    const roots = new Set<string>();
    const dirs: string[] = [];
    for (const dir of [...input.repos, agent.cwd]) {
      const root = (await repoRoot(dir, signal)) ?? dir;
      if (roots.has(root)) continue;
      roots.add(root);
      dirs.push(root);
    }
    const baseline = readBaseline(agent.metadata);
    const reports = await Promise.all(
      dirs.map(async (dir) => {
        const raw = await readGitState(dir, signal);
        return { dir, report: raw ? await excludeBaseline(dir, raw, baseline, signal) : null };
      }),
    );
    if (!input.keepUncommitted) {
      const problem = leftoverProblem(reports);
      if (problem) return { isError: true, text: problem };
    }
    // The card shows the branch where the work happened: the first repo listed, else the cwd.
    const report = reports.find((entry) => entry.report)?.report ?? null;
    const id = randomUUID();
    const at = new Date().toISOString();
    const state: WrapUpState = { id, status: "ready", at };
    try {
      await paseo.agents.ref(agent.id).setMetadata({ [WRAP_UP_METADATA_KEY]: state });
    } catch {
      // The card still renders; it just cannot tell an older wrap-up from the latest.
    }
    if (agent.workspaceId && (await isStageTrackingEnabled())) {
      try {
        const workspace = await findWorkspace(paseo, agent.workspaceId);
        const patch = wrapUpWorkspacePatch(workspace?.metadata, at);
        if (Object.keys(patch).length > 0) await paseo.workspaces.ref(agent.workspaceId).setMetadata(patch);
      } catch {
        // The sidebar keeps the old stage; the card itself is unaffected.
      }
    }
    return {
      text: ["Card shown.", encodeReceipt({ id, git: report?.state ?? null })].join(
        "\n\n",
      ),
    };
  },
  });
}

export const wrapUpTool = wrapUpToolFor();
