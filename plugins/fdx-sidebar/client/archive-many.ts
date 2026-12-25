import { archiveOne, inspectArchive, archiveScope, ArchiveWarning, checkArchive } from "./archive";
import type { PluginPaseoApi, WorkspaceRef } from "@getpaseo/plugin/client";

const CONCURRENCY = 3;

export interface ArchiveTarget {
  readonly ref: WorkspaceRef;
  readonly title: string;
  readonly warning?: ArchiveWarning;
}

export interface ArchiveOutcome {
  readonly archived: number;
  /** Targets never started because `stopped` turned true. */
  readonly cancelled: number;
  readonly failures: readonly (ArchiveTarget & { error: string })[];
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Archives `targets` a few at a time, calling `onFinished` after each; stops starting new ones once `stopped()` is true. */
export async function archiveMany(
  paseo: PluginPaseoApi,
  targets: readonly ArchiveTarget[],
  onFinished: (finished: number, target: ArchiveTarget, warning?: ArchiveWarning) => void,
  stopped: () => boolean = () => false,
): Promise<ArchiveOutcome> {
  let next = 0;
  let finished = 0;
  let archived = 0;
  const failures: (ArchiveTarget & { error: string })[] = [];
  const blocked = await inspectArchive(targets.map((t) => t.ref));
  const worker = async () => {
    while (!stopped() && next < targets.length) {
      const target = targets[next++]!;
      let warning: ArchiveWarning | undefined;
      try {
        const scope = archiveScope([target.ref]);
        const confirmed = checkArchive(
          scope,
          [{ reference: target.ref, title: target.title }],
          blocked,
          target.warning,
        );
        await archiveOne(paseo, target.ref, target.warning, scope, confirmed);
        archived += 1;
      } catch (failure) {
        if (failure instanceof ArchiveWarning) warning = failure;
        failures.push({
          ref: target.ref,
          title: target.title,
          error: errorText(failure),
          ...(warning ? { warning } : {}),
        });
      }
      finished += 1;
      onFinished(finished, target, warning);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker));
  return { archived, cancelled: targets.length - finished, failures };
}
