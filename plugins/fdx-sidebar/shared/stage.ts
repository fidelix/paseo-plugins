import { DEFAULT_FDX_STAGES, type FdxMetadata, type FdxSource } from "./metadata-keys";

/** One station of the stage track. */
export interface StageDefinition {
  readonly id: string;
  readonly label: string;
  readonly shortLabel: string;
}

export const STAGES: readonly StageDefinition[] = DEFAULT_FDX_STAGES;

/** What the derived stage reads from a workspace's pull request and diff. */
export interface StageSignals {
  /** Null when the workspace has no pull request. */
  readonly pullRequest: {
    readonly state: string;
    readonly isMerged: boolean;
    readonly isDraft: boolean;
    readonly reviewDecision: "pending" | "approved" | "changes_requested" | null;
  } | null;
  /** The workspace has uncommitted or unpushed changes. */
  readonly hasDiff: boolean;
}

/**
 * The stage implied by git and pull request state alone, with no agent or user input:
 * merged is Post; an approved open pull request is CI; any other open one is Review, or
 * Implementation while a draft; without one, changes mean Implementation and none mean Ideation.
 */
export function deriveStageId(signals: StageSignals): string {
  const pr = signals.pullRequest;
  if (pr?.isMerged) return "post";
  if (pr && pr.state.toLowerCase() === "open") {
    if (pr.isDraft) return "implementation";
    if (pr.reviewDecision === "approved") return "ci";
    return "review";
  }
  return signals.hasDiff ? "implementation" : "ideation";
}

export interface ResolvedStage {
  readonly index: number;
  readonly stage: StageDefinition;
  readonly detail: string | null;
  /** Who set it; "derived" when read from git and pull request state. */
  readonly source: FdxSource;
}

/** A stage marked in `fdx.stage` wins over the derived one; an unknown id falls back to the derived stage. */
export function resolveStage(fdx: FdxMetadata, signals: StageSignals, stages: readonly StageDefinition[] = STAGES): ResolvedStage {
  const marked = fdx.stage ? stages.findIndex((stage) => stage.id === fdx.stage) : -1;
  if (marked >= 0) {
    return { index: marked, stage: stages[marked], detail: fdx.stageDetail, source: fdx.stageSource ?? "agent" };
  }
  const derivedId = deriveStageId(signals);
  const index = Math.max(0, stages.findIndex((stage) => stage.id === derivedId));
  return { index, stage: stages[index], detail: null, source: "derived" };
}
