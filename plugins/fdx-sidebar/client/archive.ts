import type { PluginPaseoApi, WorkspaceRef } from "@getpaseo/plugin/client";
import { hostClient } from "./host-client";

interface Inspection {
  workspaceId: string;
  error: string | null;
  warnings?: readonly { message: string; plugin?: { name: string } }[];
}
interface ArchiveClient {
  getLastServerInfoMessage?(): { features?: { workspaceArchiveWarnings?: boolean } } | null;
  inspectWorkspaceArchive?(ids: string[]): Promise<{ results: Inspection[]; error?: string | null }>;
}

export class ArchiveWarning extends Error {
  constructor(message: string, readonly scope: string, readonly warnings: ReadonlyMap<string, string>) {
    super(message);
  }
}

function issue(result: Omit<Inspection, "workspaceId">): Error | undefined {
  // A blocked archive also sets `error`, to a one-line summary of the warnings, so read the warnings first.
  if (!result.warnings?.length) return result.error ? new Error(result.error) : undefined;
  const text = result.warnings.map((w) => (w.plugin ? w.plugin.name + ": " + w.message : w.message)).join("\n");
  return new HostWarning(text, JSON.stringify(result.warnings));
}

class HostWarning extends Error {
  constructor(message: string, readonly signature: string) {
    super(message);
  }
}

export function archiveScope(refs: readonly WorkspaceRef[]): string {
  return JSON.stringify(refs.map((ref) => JSON.stringify([ref.hostId, ref.id])).sort());
}

// Only an explicit retry of this selection can acknowledge the exact warnings shown.
export function checkArchive(
  scope: string,
  targets: readonly { reference: WorkspaceRef; title: string }[],
  blocked: ReadonlyMap<string, Error>,
  retry?: ArchiveWarning,
): ReadonlySet<string> {
  const warnings = new Map<string, string>();
  const messages: string[] = [];
  for (const { reference, title } of targets) {
    const problem = blocked.get(reference.key);
    if (!problem) continue;
    // A single target needs no name: its row or the failure list already shows it.
    const message = targets.length > 1 ? reference.hostId + " · " + title + ": " + problem.message : problem.message;
    if (!(problem instanceof HostWarning)) throw new Error(message);
    messages.push(message);
    warnings.set(reference.key, problem.signature);
  }
  if (
    warnings.size &&
    (retry?.scope !== scope || [...warnings].some(([key, signature]) => retry.warnings.get(key) !== signature))
  ) {
    throw new ArchiveWarning(messages.join("\n"), scope, warnings);
  }
  return new Set(warnings.keys());
}

// Inspect the complete selection on each capable host, including shared worktrees.
// A forced archive skips plugin checks, so inspect again before accepting a retry.
export async function inspectArchive(refs: readonly WorkspaceRef[]) {
  const groups = new Map<string, WorkspaceRef[]>();
  const blocked = new Map<string, Error>();
  for (const ref of refs) {
    const group = groups.get(ref.hostId) ?? [];
    group.push(ref);
    groups.set(ref.hostId, group);
  }
  await Promise.all(
    [...groups].map(async ([id, group]) => {
      try {
        const client = hostClient(id) as ArchiveClient | null;
        if (
          !client?.getLastServerInfoMessage?.()?.features?.workspaceArchiveWarnings ||
          !client.inspectWorkspaceArchive
        )
          return;
        const { results, error } = await client.inspectWorkspaceArchive(group.map((ref) => ref.id));
        if (error) throw new Error(error);
        const byId = new Map(results.map((result) => [result.workspaceId, result]));
        for (const ref of group) {
          const result = byId.get(ref.id);
          const problem = result ? issue(result) : new Error("Missing archive inspection result");
          if (problem) blocked.set(ref.key, problem);
        }
      } catch (error) {
        for (const ref of group) blocked.set(ref.key, new Error(String(error)));
      }
    }),
  );
  return blocked;
}

interface RetainedFolder {
  hostId: string;
  path: string;
  reason: string;
}

let retained: readonly RetainedFolder[] = [];
const subscribers = new Set<() => void>();
export const retainedFolders = {
  subscribe(listener: () => void) {
    subscribers.add(listener);
    return () => {
      subscribers.delete(listener);
    };
  },
  read: () => retained,
  dismiss(folder: RetainedFolder) {
    retained = retained.filter((item) => item !== folder);
    subscribers.forEach((listener) => listener());
  },
};

export async function archiveOne(
  paseo: PluginPaseoApi,
  ref: WorkspaceRef,
  retry?: ArchiveWarning,
  scope = archiveScope([ref]),
  confirmed?: ReadonlySet<string>,
) {
  // `force` arrived in SDK 0.22. Only hosts that report warnings, which are newer, ever receive it.
  const handle = paseo.workspaces.ref(ref) as unknown as {
    archive(options?: { force?: boolean }): Promise<Omit<Inspection, "workspaceId"> & { archivedAt: string | null }>;
  };
  // Older hosts may report warnings only on the archive call itself.
  const forced = confirmed?.has(ref.key) ?? false;
  let result = forced ? await handle.archive({ force: true }) : await handle.archive();
  let problem = issue(result);
  if (!forced && !result.archivedAt && problem instanceof HostWarning) {
    if (retry?.scope !== scope || retry.warnings.get(ref.key) !== problem.signature) {
      throw new ArchiveWarning(problem.message, scope, new Map([[ref.key, problem.signature]]));
    }
    result = await handle.archive({ force: true });
    problem = issue(result);
  }
  if (problem || !result.archivedAt) throw problem ?? new Error("The host did not confirm the archive.");
  // The daemon forwards this optional protocol field even on SDK versions that omit
  // it from PaseoWorkspaceArchiveResult. An absent field proves nothing about disk use.
  const folder = "directoryLeftBehind" in result ? result.directoryLeftBehind : null;
  if (
    folder &&
    typeof folder === "object" &&
    "path" in folder &&
    typeof folder.path === "string" &&
    "reason" in folder &&
    typeof folder.reason === "string"
  ) {
    retained = [
      ...retained.filter((item) => item.hostId !== ref.hostId || item.path !== folder.path),
      { hostId: ref.hostId, path: folder.path, reason: folder.reason },
    ];
    subscribers.forEach((listener) => listener());
  }
}
