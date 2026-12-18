import { z } from "zod";

/** JSON-serializable value compatible with Paseo workspace/agent metadata patches. */
export type FdxJsonValue =
  | null
  | boolean
  | number
  | string
  | FdxJsonValue[]
  | { [key: string]: FdxJsonValue };

export type FdxMetadataPatch = Record<string, FdxJsonValue>;

/**
 * Canonical `workspace.metadata` keys shared across the FDX plugin suite
 * (`fdx-sidebar`, `fdx-lifecycle`, and future workflow/Mastra extensions).
 *
 * All plugins read/write these flat top-level keys on `workspace.metadata` via
 * `paseo.workspaces.ref(ws).setMetadata(patch)`. Setting a key to `null` removes it.
 */
export const FDX_METADATA_KEYS = {
  /** Domain identifier (e.g. "billing", "onboarding", or an id from `.paseo/fdx.json`). */
  domain: "fdx.domain",
  /** Origin of `fdx.domain` for precedence enforcement. */
  domainSource: "fdx.domainSource",
  /** ISO-8601 timestamp when `fdx.domain` was last updated. */
  domainSetAt: "fdx.domainSetAt",

  /** Workflow stage identifier (default: ideation | implementation | review | ci | post, or custom from `.paseo/fdx.json`). */
  stage: "fdx.stage",
  /** Short freeform stage sub-label (<= 24 chars, e.g. "CI 3/4", "Awaiting QA"). */
  stageDetail: "fdx.stageDetail",
  /** Origin of `fdx.stage` / `fdx.stageDetail` for precedence enforcement. */
  stageSource: "fdx.stageSource",
  /** ISO-8601 timestamp when `fdx.stage` was last updated. */
  stageSetAt: "fdx.stageSetAt",

  /** Explicit parent workspace id (overrides Paseo's native `parentWorkspace`). */
  parentWorkspaceId: "fdx.parentWorkspaceId",
  /** Only set for explicit links to another host. Legacy links are local. */
  parentHostId: "fdx.parentHostId",
  /** When `true`, explicitly detaches this workspace to root even when Paseo reports a native `parentWorkspace`. */
  detached: "fdx.detached",
} as const;

export type FdxMetadataKey = (typeof FDX_METADATA_KEYS)[keyof typeof FDX_METADATA_KEYS];

/**
 * Canonical `agent.metadata` keys shared across the FDX plugin suite.
 *
 * Note: `fdx.wrapUp` lives on **agent** metadata (not workspace metadata), matching
 * `plugins/fdx-lifecycle/shared/wrap-up.ts` (`WRAP_UP_METADATA_KEY`).
 */
export const FDX_AGENT_METADATA_KEYS = {
  /**
   * Latest wrap-up state written by `fdx-lifecycle`:
   * `{ id: string, status: "ready" | "continued" | "superseded", at: ISO string }`.
   *
   * - `ready`: active wrap-up card waiting on the user (sidebar signal for "ready to archive")
   * - `continued`: user selected follow-ups from the wrap-up card and sent them back
   * - `superseded`: another agent turn started after the wrap-up
   */
  wrapUp: "fdx.wrapUp",
  /** Written by fdx-grill; the active round is retired on submission or the next user turn. */
  grillActive: "fdxGrill.active",
  grillSubmitted: "fdxGrill.submitted",
} as const;

export type FdxAgentMetadataKey =
  (typeof FDX_AGENT_METADATA_KEYS)[keyof typeof FDX_AGENT_METADATA_KEYS];

export const FDX_WRAP_UP_STATUSES = ["ready", "continued", "superseded"] as const;
export type FdxWrapUpStatus = (typeof FDX_WRAP_UP_STATUSES)[number];

export const fdxWrapUpStatusSchema = z.enum(FDX_WRAP_UP_STATUSES);

export const fdxAgentWrapUpSchema = z.object({
  id: z.string(),
  status: fdxWrapUpStatusSchema,
  at: z.string(),
});

export type FdxAgentWrapUp = z.output<typeof fdxAgentWrapUpSchema>;

/**
 * Precedence ladder for `fdx.domain` and `fdx.stage` writes:
 * `user (5) > workflow (4) > agent (3) > auto (2) > derived (1)`.
 *
 * - `derived`: deterministic fallback inferred from git/PR/CI state (never persisted unless explicitly materialized)
 * - `auto`: background heuristic or LLM fallback classifier (`fdx-lifecycle`)
 * - `agent`: explicit agent tool call (`set_workspace_context`)
 * - `workflow`: deterministic external workflow, hook, or Mastra pipeline
 * - `user`: direct manual user action in the sidebar UI (drag-and-drop, menu, picker)
 */
export const FDX_SOURCES = ["derived", "auto", "agent", "workflow", "user"] as const;
export type FdxSource = (typeof FDX_SOURCES)[number];

export const fdxSourceSchema = z.enum(FDX_SOURCES);

export const FDX_SOURCE_PRIORITY: Readonly<Record<FdxSource, number>> = {
  derived: 1,
  auto: 2,
  agent: 3,
  workflow: 4,
  user: 5,
};

/**
 * Returns true when a writer with `incoming` source is allowed to overwrite a field
 * currently owned by `current` source. Equal priority overwrites; lower priority does not.
 */
export function canOverwriteFdxSource(
  current: FdxSource | null | undefined,
  incoming: FdxSource,
): boolean {
  if (!current) return true;
  return FDX_SOURCE_PRIORITY[incoming] >= FDX_SOURCE_PRIORITY[current];
}

export function isFdxSource(value: unknown): value is FdxSource {
  return typeof value === "string" && value in FDX_SOURCE_PRIORITY;
}

/** Default 5-stage Metro track when a repository does not override stages in `.paseo/fdx.json`. */
export const DEFAULT_FDX_STAGES = [
  { id: "ideation", label: "Ideation", shortLabel: "Ideation" },
  { id: "implementation", label: "Implementation", shortLabel: "Impl" },
  { id: "review", label: "Review", shortLabel: "Review" },
  { id: "ci", label: "CI & QA", shortLabel: "CI" },
  { id: "post", label: "Post", shortLabel: "Post" },
] as const;

export type DefaultFdxStageId = (typeof DEFAULT_FDX_STAGES)[number]["id"];

export const FDX_STAGE_DETAIL_MAX_LENGTH = 24;

/** Optional per-repository configuration file read by `fdx-sidebar` and `fdx-lifecycle`. */
export const FDX_PROJECT_CONFIG_PATH = ".paseo/fdx.json";

export const fdxDomainConfigSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
  color: z.string().optional(),
  icon: z.string().optional(),
  pathPatterns: z.array(z.string()).optional(),
  branchPrefixes: z.array(z.string()).optional(),
});

export type FdxDomainConfig = z.output<typeof fdxDomainConfigSchema>;

export const fdxStageConfigSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  shortLabel: z.string().min(1).optional(),
});

export type FdxStageConfig = z.output<typeof fdxStageConfigSchema>;

export const fdxProjectConfigSchema = z.object({
  version: z.literal(1).default(1),
  domains: z.array(fdxDomainConfigSchema).optional(),
  stages: z.array(fdxStageConfigSchema).min(2).optional(),
});

export type FdxProjectConfig = z.output<typeof fdxProjectConfigSchema>;

/** Typed view over all `fdx.*` keys parsed from a workspace's `metadata` record. */
export interface FdxMetadata {
  readonly domain: string | null;
  readonly domainSource: FdxSource | null;
  readonly domainSetAt: string | null;
  readonly stage: string | null;
  readonly stageDetail: string | null;
  readonly stageSource: FdxSource | null;
  readonly stageSetAt: string | null;
  readonly parentWorkspaceId: string | null;
  readonly parentHostId: string | null;
  readonly detached: boolean;
}

export const EMPTY_FDX_METADATA: FdxMetadata = {
  domain: null,
  domainSource: null,
  domainSetAt: null,
  stage: null,
  stageDetail: null,
  stageSource: null,
  stageSetAt: null,
  parentWorkspaceId: null,
  parentHostId: null,
  detached: false,
};

function readNonEmptyString(raw: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = raw[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readSource(raw: Readonly<Record<string, unknown>>, key: string): FdxSource | null {
  const value = raw[key];
  return isFdxSource(value) ? value : null;
}

/** Normalizes a freeform stage detail string to the contract length limit (24 chars). */
export function normalizeStageDetail(detail: string | null | undefined): string | null {
  if (typeof detail !== "string") return null;
  const trimmed = detail.trim();
  if (trimmed.length === 0) return null;
  return trimmed.length <= FDX_STAGE_DETAIL_MAX_LENGTH
    ? trimmed
    : trimmed.slice(0, FDX_STAGE_DETAIL_MAX_LENGTH);
}

/** Safely parses `fdx.*` workspace fields from any `workspace.metadata` object. */
export function readFdxMetadata(
  metadata: Readonly<Record<string, unknown>> | null | undefined,
): FdxMetadata {
  if (!metadata) return EMPTY_FDX_METADATA;
  return {
    domain: readNonEmptyString(metadata, FDX_METADATA_KEYS.domain),
    domainSource: readSource(metadata, FDX_METADATA_KEYS.domainSource),
    domainSetAt: readNonEmptyString(metadata, FDX_METADATA_KEYS.domainSetAt),
    stage: readNonEmptyString(metadata, FDX_METADATA_KEYS.stage),
    stageDetail: normalizeStageDetail(readNonEmptyString(metadata, FDX_METADATA_KEYS.stageDetail)),
    stageSource: readSource(metadata, FDX_METADATA_KEYS.stageSource),
    stageSetAt: readNonEmptyString(metadata, FDX_METADATA_KEYS.stageSetAt),
    parentHostId: readNonEmptyString(metadata, FDX_METADATA_KEYS.parentHostId),
    parentWorkspaceId: readNonEmptyString(metadata, FDX_METADATA_KEYS.parentWorkspaceId),
    detached: metadata[FDX_METADATA_KEYS.detached] === true,
  };
}

/** Safely parses `fdx.wrapUp` from an agent's `metadata` record. */
export function readFdxAgentWrapUp(
  agentMetadata: Readonly<Record<string, unknown>> | null | undefined,
): FdxAgentWrapUp | null {
  if (!agentMetadata) return null;
  const parsed = fdxAgentWrapUpSchema.safeParse(agentMetadata[FDX_AGENT_METADATA_KEYS.wrapUp]);
  return parsed.success ? parsed.data : null;
}

/** Builds a workspace metadata patch to assign or clear `fdx.domain`. */
export function buildDomainMetadataPatch(input: {
  domainId: string | null;
  source: FdxSource;
  at?: string;
}): FdxMetadataPatch {
  const normalized = typeof input.domainId === "string" ? input.domainId.trim() : null;
  if (!normalized) {
    return {
      [FDX_METADATA_KEYS.domain]: null,
      [FDX_METADATA_KEYS.domainSource]: input.source === "user" ? "user" : null,
      [FDX_METADATA_KEYS.domainSetAt]:
        input.source === "user" ? (input.at ?? new Date().toISOString()) : null,
    };
  }
  return {
    [FDX_METADATA_KEYS.domain]: normalized,
    [FDX_METADATA_KEYS.domainSource]: input.source,
    [FDX_METADATA_KEYS.domainSetAt]: input.at ?? new Date().toISOString(),
  };
}

/** Builds a workspace metadata patch to set or clear `fdx.stage` and optional `fdx.stageDetail`. */
export function buildStageMetadataPatch(input: {
  stageId: string | null;
  detail?: string | null;
  source: FdxSource;
  at?: string;
}): FdxMetadataPatch {
  const normalizedStage = typeof input.stageId === "string" ? input.stageId.trim() : null;
  if (!normalizedStage) {
    return {
      [FDX_METADATA_KEYS.stage]: null,
      [FDX_METADATA_KEYS.stageDetail]: null,
      [FDX_METADATA_KEYS.stageSource]: null,
      [FDX_METADATA_KEYS.stageSetAt]: null,
    };
  }
  const patch: FdxMetadataPatch = {
    [FDX_METADATA_KEYS.stage]: normalizedStage,
    [FDX_METADATA_KEYS.stageSource]: input.source,
    [FDX_METADATA_KEYS.stageSetAt]: input.at ?? new Date().toISOString(),
  };
  if (input.detail !== undefined) {
    patch[FDX_METADATA_KEYS.stageDetail] = normalizeStageDetail(input.detail);
  }
  return patch;
}

/** Explicitly parents a workspace under `parentWorkspaceId` and clears any prior `fdx.detached` flag. */
export function buildParentWorkspacePatch(parentWorkspaceId: string, remoteHostId: string | null = null): FdxMetadataPatch {
  return {
    [FDX_METADATA_KEYS.parentWorkspaceId]: parentWorkspaceId,
    [FDX_METADATA_KEYS.parentHostId]: remoteHostId,
    [FDX_METADATA_KEYS.detached]: null,
  };
}

/** Explicitly detaches a workspace to root, overriding Paseo's native `parentWorkspace`. */
export function buildDetachParentPatch(): FdxMetadataPatch {
  return {
    [FDX_METADATA_KEYS.parentWorkspaceId]: null,
    [FDX_METADATA_KEYS.parentHostId]: null,
    [FDX_METADATA_KEYS.detached]: true,
  };
}

/** Removes explicit parenting overrides so the workspace falls back to Paseo's native `parentWorkspace`. */
export function buildResetParentPatch(): FdxMetadataPatch {
  return {
    [FDX_METADATA_KEYS.parentWorkspaceId]: null,
    [FDX_METADATA_KEYS.parentHostId]: null,
    [FDX_METADATA_KEYS.detached]: null,
  };
}

/** Builds an agent metadata patch for `fdx.wrapUp`. */
export function buildAgentWrapUpPatch(wrapUp: FdxAgentWrapUp | null): FdxMetadataPatch {
  return {
    [FDX_AGENT_METADATA_KEYS.wrapUp]: wrapUp
      ? { id: wrapUp.id, status: wrapUp.status, at: wrapUp.at }
      : null,
  };
}
