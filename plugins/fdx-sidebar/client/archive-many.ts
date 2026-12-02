import type { PluginPaseoApi, WorkspaceRef } from "@getpaseo/plugin/client";

const CONCURRENCY = 3;

export interface ArchiveTarget {
  readonly ref: WorkspaceRef;
  readonly title: string;
}

export interface ArchiveOutcome {
  readonly archived: number;
  /** Targets never started because `stopped` turned true. */
  readonly cancelled: number;
  readonly failures: readonly { title: string; error: string }[];
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Archives `targets` a few at a time, calling `onFinished` after each; stops starting new ones once `stopped()` is true. */
export async function archiveMany(
  paseo: PluginPaseoApi,
  targets: readonly ArchiveTarget[],
  onFinished: (finished: number) => void,
  stopped: () => boolean = () => false,
): Promise<ArchiveOutcome> {
  let next = 0;
  let finished = 0;
  let archived = 0;
  const failures: { title: string; error: string }[] = [];
  const worker = async () => {
    while (!stopped() && next < targets.length) {
      const target = targets[next++]!;
      try {
        const result = await paseo.workspaces.ref(target.ref).archive();
        if (result.error) failures.push({ title: target.title, error: result.error });
        else archived += 1;
      } catch (failure) {
        failures.push({ title: target.title, error: errorText(failure) });
      }
      finished += 1;
      onFinished(finished);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, targets.length) }, worker));
  return { archived, cancelled: targets.length - finished, failures };
}
