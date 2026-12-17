export interface HostProjectEntry {
  readonly projectId: string;
  readonly projectKey: string;
  readonly rootPath: string;
}

export interface ProjectIdentityResult {
  /** Host-qualified project ref key (`JSON.stringify([hostId, projectId])`) -> canonical project identity key. */
  readonly identities: ReadonlyMap<string, string>;
  /** Host-qualified project ref keys belonging to worktree directories registered as standalone projects. */
  readonly worktreeProjectKeys: ReadonlySet<string>;
}

const WORKTREE_PATH_PATTERN = /(?:^|\/)(?:\.paseo\/worktrees|\.codex\/worktrees|\.worktrees)(?:\/|$)/i;

/** Normalizes slashes and trims trailing separators for reliable path equality checks across platforms. */
export function normalizeProjectPath(path: string | null | undefined): string {
  if (!path) return "";
  const normalized = path.trim().replace(/\\/g, "/");
  if (normalized.length <= 1) return normalized;
  return normalized.replace(/\/+$/, "");
}

/** Git reports the main checkout even for worktrees created outside Paseo. */
export function worktreeOwnerRoot(
  projectRootPath: string | null | undefined,
  checkout: { readonly mainRepoRoot?: string | null } | null | undefined,
): string | null {
  const root = normalizeProjectPath(projectRootPath);
  const main = normalizeProjectPath(checkout?.mainRepoRoot);
  return root && main && root !== main ? main : null;
}

/** True when a project's root path is inside a known worktree container rather than a primary checkout. */
export function isWorktreeProjectPath(rootPath: string | null | undefined): boolean {
  const normalized = normalizeProjectPath(rootPath);
  return normalized.length > 0 && WORKTREE_PATH_PATTERN.test(normalized);
}

/**
 * Resolves host-qualified project ref keys to canonical project identities.
 *
 * Paseo merges projects across hosts when each host has a single project for a shared `projectKey`
 * (e.g. `remote:github.com/org/repo`). Occasionally Paseo also registers a Paseo-owned worktree
 * directory (under `.paseo/worktrees/...`) as its own standalone project with the exact same
 * `projectKey`. Counting those stray worktree projects as peers would push the per-host count past 1,
 * causing the real primary project to lose its shared identity and disappear from merged views.
 *
 * Instead, only primary (non-worktree) projects count toward the per-host uniqueness check, and any
 * worktree project folds into its owning primary project (by `mainRepoRoot` when known, or by shared
 * `projectKey` when unambiguous).
 */
export function computeProjectIdentities(
  hostsProjects: ReadonlyMap<string, readonly HostProjectEntry[]>,
  worktreeMainRootsByHost?: ReadonlyMap<string, ReadonlyMap<string, string>>,
): ProjectIdentityResult {
  const identities = new Map<string, string>();
  const worktreeProjectKeys = new Set<string>();

  for (const [hostId, projects] of hostsProjects) {
    const worktreeMainRoots = worktreeMainRootsByHost?.get(hostId);
    const primary: HostProjectEntry[] = [];
    const worktrees: HostProjectEntry[] = [];

    for (const project of projects) {
      if (isWorktreeProjectPath(project.rootPath) || worktreeMainRoots?.has(project.projectId)) {
        worktrees.push(project);
      } else {
        primary.push(project);
      }
    }

    const primaryCounts = new Map<string, number>();
    const primaryByRoot = new Map<string, HostProjectEntry>();
    for (const project of primary) {
      if (project.projectKey) {
        primaryCounts.set(project.projectKey, (primaryCounts.get(project.projectKey) ?? 0) + 1);
      }
      const normalizedRoot = normalizeProjectPath(project.rootPath);
      if (normalizedRoot && !primaryByRoot.has(normalizedRoot)) {
        primaryByRoot.set(normalizedRoot, project);
      }
    }

    for (const project of primary) {
      if (project.projectKey && primaryCounts.get(project.projectKey) === 1) {
        identities.set(JSON.stringify([hostId, project.projectId]), project.projectKey);
      }
    }

    for (const project of worktrees) {
      const refKey = JSON.stringify([hostId, project.projectId]);
      worktreeProjectKeys.add(refKey);

      const mainRoot = worktreeMainRoots?.get(project.projectId);
      if (mainRoot) {
        const owner = primaryByRoot.get(normalizeProjectPath(mainRoot));
        if (owner) {
          const ownerRefKey = JSON.stringify([hostId, owner.projectId]);
          identities.set(refKey, identities.get(ownerRefKey) ?? ownerRefKey);
          continue;
        }
      }

      if (project.projectKey && (primaryCounts.get(project.projectKey) ?? 0) <= 1) {
        identities.set(refKey, project.projectKey);
      }
    }
  }

  return { identities, worktreeProjectKeys };
}
