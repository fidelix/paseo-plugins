import { defineAgentTool } from "@getpaseo/plugin/server";
import { z } from "zod";
import {
  FDX_STAGE_DETAIL_MAX_LENGTH,
  buildDomainMetadataPatch,
  buildStageMetadataPatch,
  canOverwriteFdxSource,
  readFdxMetadata,
  type FdxMetadataPatch,
} from "../shared/fdx-contract.js";
import {
  DOMAIN_ID_PATTERN,
  domainList,
  findWorkspace,
  isWithin,
  loadProjectContext,
  type ProjectContext,
  type WorkspaceEntry,
} from "./context.js";

export const CONTEXT_TOOL = "set_workspace_context";

export const CONTEXT_DESCRIPTION = [
  "Tag a workspace with its domain and stage so the user's sidebar groups and tracks it.",
  "Call it once you understand what the task is about, and again when the stage changes.",
  "domain: the product or system area the work belongs to, as a short kebab-case id (e.g. billing, e2e-ci, sandbox). Reuse an existing domain whenever one fits; the result lists them.",
  "stage: where the work is: ideation (exploring, planning), implementation, review (PR open, addressing feedback), ci (waiting on CI or QA), post (merged or delivered; wrap_up sets it for you).",
  `stageDetail: optional note of up to ${FDX_STAGE_DETAIL_MAX_LENGTH} characters shown beside the stage, e.g. "CI 3/4" or "Awaiting QA".`,
  "workspaceId: set it to classify a workspace you created below yours, e.g. put a sub-task in a different domain. Omit it for your own workspace.",
  "Call with no fields to read the current values and the known domains and stages.",
  "Values the user or a workflow set win over yours; the result says when that happens. Do not fight it.",
].join(" ");

export const contextInputSchema = z.object({
  workspaceId: z.string().min(1).optional().describe("A workspace below yours; omit for your own"),
  domain: z
    .string()
    .nullable()
    .optional()
    .describe("kebab-case domain id; null clears it"),
  stage: z.string().min(1).optional().describe("Stage id: ideation, implementation, review, ci, post, or the project's own"),
  stageDetail: z
    .string()
    .max(80)
    .nullable()
    .optional()
    .describe(`Up to ${FDX_STAGE_DETAIL_MAX_LENGTH} characters; null clears it`),
});
export type ContextInput = z.output<typeof contextInputSchema>;

export interface ContextPlan {
  patch: FdxMetadataPatch;
  lines: string[];
  error?: string;
}

/** Decides what to write. Pure, so precedence and validation are testable without a daemon. */
export function planContextUpdate(
  input: ContextInput,
  target: WorkspaceEntry,
  context: Pick<ProjectContext, "declaredDomains" | "stages">,
  at = new Date().toISOString(),
): ContextPlan {
  const current = readFdxMetadata(target.metadata);
  const patch: FdxMetadataPatch = {};
  const lines: string[] = [];

  if (input.domain !== undefined) {
    const domain = input.domain === null ? null : input.domain.trim().toLowerCase();
    if (domain !== null && !DOMAIN_ID_PATTERN.test(domain)) {
      return { patch, lines, error: `"${input.domain}" is not a valid domain id. Use lowercase letters, digits and dashes, e.g. "billing" or "e2e-ci".` };
    }
    if (domain !== null && context.declaredDomains.length > 0 && !context.declaredDomains.some((d) => d.id === domain)) {
      return {
        patch,
        lines,
        error: `"${domain}" is not one of this project's domains (.paseo/fdx.json): ${context.declaredDomains.map((d) => d.id).join(", ")}.`,
      };
    }
    if (!canOverwriteFdxSource(current.domainSource, "agent")) {
      lines.push(`Domain stays "${current.domain ?? "unassigned"}": the ${current.domainSource} set it.`);
    } else if (domain === current.domain) {
      lines.push(`Domain already "${domain ?? "unassigned"}".`);
    } else {
      Object.assign(patch, buildDomainMetadataPatch({ domainId: domain, source: "agent", at }));
      lines.push(domain ? `Domain set to "${domain}".` : "Domain cleared.");
    }
  }

  if (input.stage !== undefined || input.stageDetail !== undefined) {
    const stage = input.stage?.trim().toLowerCase() ?? current.stage;
    if (!stage) {
      return { patch, lines, error: "stageDetail needs a stage. Pass stage too." };
    }
    if (!context.stages.some((s) => s.id === stage)) {
      return { patch, lines, error: `"${stage}" is not a stage here. Stages: ${context.stages.map((s) => s.id).join(", ")}.` };
    }
    if (!canOverwriteFdxSource(current.stageSource, "agent")) {
      lines.push(`Stage stays "${current.stage}": the ${current.stageSource} set it.`);
    } else {
      Object.assign(patch, buildStageMetadataPatch({ stageId: stage, detail: input.stageDetail, source: "agent", at }));
      const detail = input.stageDetail === undefined ? current.stageDetail : input.stageDetail;
      lines.push(`Stage set to "${stage}"${detail ? ` (${detail.slice(0, FDX_STAGE_DETAIL_MAX_LENGTH)})` : ""}.`);
    }
  }

  return { patch, lines };
}

function describe(target: WorkspaceEntry, context: ProjectContext): string[] {
  const fdx = readFdxMetadata(target.metadata);
  const name = target.title || target.name;
  return [
    `Workspace ${target.id} (${name}): domain ${fdx.domain ?? "unassigned"}${fdx.domainSource ? ` [${fdx.domainSource}]` : ""}, stage ${fdx.stage ?? "unset"}${fdx.stageDetail ? ` (${fdx.stageDetail})` : ""}${fdx.stageSource ? ` [${fdx.stageSource}]` : ""}.`,
    `Known domains: ${domainList(context)}.`,
    `Stages: ${context.stages.map((s) => s.id).join(", ")}.`,
  ];
}

export const contextTool = defineAgentTool({
  name: CONTEXT_TOOL,
  title: "Set workspace context",
  description: CONTEXT_DESCRIPTION,
  input: contextInputSchema,
  async execute(input, { agent, paseo }) {
    if (!agent.workspaceId) return { isError: true, text: "This agent is not in a workspace." };
    const own = await findWorkspace(paseo, agent.workspaceId);
    if (!own) return { isError: true, text: `Workspace ${agent.workspaceId} was not found.` };
    const context = await loadProjectContext(paseo, own);
    const targetId = input.workspaceId ?? own.id;
    const target = context.workspaces.find((workspace) => workspace.id === targetId);
    if (!target) {
      return { isError: true, text: `Workspace ${targetId} is not in this project, or it is archived.` };
    }
    if (target.id !== own.id && !isWithin(target.id, own.id, context.workspaces)) {
      return { isError: true, text: `Workspace ${targetId} is not below yours (${own.id}); you can only classify your own workspace and the ones under it.` };
    }

    const plan = planContextUpdate(input, target, context);
    if (plan.error) return { isError: true, text: [plan.error, ...describe(target, context)].join("\n") };
    if (Object.keys(plan.patch).length > 0) {
      await paseo.workspaces.ref(target.id).setMetadata(plan.patch);
      target.metadata = { ...target.metadata, ...plan.patch };
    }
    return { text: [...plan.lines, ...describe(target, context)].join("\n") };
  },
});

export function contextInstructions(context: Pick<ProjectContext, "declaredDomains" | "usedDomains">): string {
  return [
    `Tag your workspace with ${CONTEXT_TOOL} once you know what the task is about: its domain (the product or system area; reuse a known one when it fits) and its stage (ideation, implementation, review, ci). Update the stage when it changes.`,
    `When you create a workspace for a sub-task, you may set its domain with workspaceId.`,
    `Known domains in this project: ${domainList(context)}.`,
  ].join(" ");
}
