import assert from "node:assert/strict";
import test from "node:test";
import {
  computeProjectIdentities,
  worktreeOwnerRoot,
  isWorktreeProjectPath,
  normalizeProjectPath,
  type HostProjectEntry,
} from "./project-identities";

test("detects Paseo and generic worktree paths across separators", () => {
  assert.equal(isWorktreeProjectPath("/Users/fidelix/.paseo/worktrees/0176qm4s/eng-1457-docs"), true);
  assert.equal(isWorktreeProjectPath("C:\\Users\\dev\\.paseo\\worktrees\\abc\\feat"), true);
  assert.equal(isWorktreeProjectPath("/Users/fidelix/.codex/worktrees/wt-1"), true);
  assert.equal(isWorktreeProjectPath("/Users/fidelix/dev/repo/.worktrees/branch"), true);
  assert.equal(isWorktreeProjectPath("/Users/fidelix/dev/storefront"), false);
  assert.equal(isWorktreeProjectPath(""), false);
  assert.equal(normalizeProjectPath("/Users/fidelix/dev/storefront///"), "/Users/fidelix/dev/storefront");
});

test("keeps primary project merged across hosts and folds Paseo worktree projects into it", () => {
  const shared = "remote:github.com/acme/storefront";
  const hostsProjects = new Map<string, readonly HostProjectEntry[]>([
    [
      "srv_macos",
      [
        { projectId: "prj_main", projectKey: shared, rootPath: "/Users/fidelix/dev/storefront" },
        {
          projectId: "prj_wt1",
          projectKey: shared,
          rootPath: "/Users/fidelix/.paseo/worktrees/0176qm4s/eng-1457-docs",
        },
        {
          projectId: "prj_wt2",
          projectKey: shared,
          rootPath: "/Users/fidelix/.paseo/worktrees/0176qm4s/eng-1458-relay",
        },
      ],
    ],
    [
      "srv_linux",
      [{ projectId: "prj_linux", projectKey: shared, rootPath: "/home/fidelix/dev/storefront" }],
    ],
  ]);

  const { identities, worktreeProjectKeys } = computeProjectIdentities(hostsProjects);

  assert.equal(identities.get(JSON.stringify(["srv_macos", "prj_main"])), shared);
  assert.equal(identities.get(JSON.stringify(["srv_macos", "prj_wt1"])), shared);
  assert.equal(identities.get(JSON.stringify(["srv_macos", "prj_wt2"])), shared);
  assert.equal(identities.get(JSON.stringify(["srv_linux", "prj_linux"])), shared);

  assert.equal(worktreeProjectKeys.has(JSON.stringify(["srv_macos", "prj_main"])), false);
  assert.equal(worktreeProjectKeys.has(JSON.stringify(["srv_linux", "prj_linux"])), false);
  assert.equal(worktreeProjectKeys.has(JSON.stringify(["srv_macos", "prj_wt1"])), true);
  assert.equal(worktreeProjectKeys.has(JSON.stringify(["srv_macos", "prj_wt2"])), true);
});

test("keeps two genuine non-worktree clones distinct on the same host while folding a worktree into its owning clone", () => {
  const shared = "remote:github.com/org/repo";
  const hostsProjects = new Map<string, readonly HostProjectEntry[]>([
    [
      "srv_macos",
      [
        { projectId: "prj_clone_a", projectKey: shared, rootPath: "/Users/fidelix/dev/repo-a" },
        { projectId: "prj_clone_b", projectKey: shared, rootPath: "/Users/fidelix/dev/repo-b" },
        {
          projectId: "prj_wt_a",
          projectKey: shared,
          rootPath: "/Users/fidelix/.paseo/worktrees/xyz/feat-a",
        },
      ],
    ],
  ]);
  const worktreeMainRoots = new Map<string, ReadonlyMap<string, string>>([
    ["srv_macos", new Map([["prj_wt_a", "/Users/fidelix/dev/repo-a"]])],
  ]);

  const { identities, worktreeProjectKeys } = computeProjectIdentities(hostsProjects, worktreeMainRoots);

  assert.equal(identities.has(JSON.stringify(["srv_macos", "prj_clone_a"])), false);
  assert.equal(identities.has(JSON.stringify(["srv_macos", "prj_clone_b"])), false);
  assert.equal(
    identities.get(JSON.stringify(["srv_macos", "prj_wt_a"])),
    JSON.stringify(["srv_macos", "prj_clone_a"]),
  );
  assert.equal(worktreeProjectKeys.has(JSON.stringify(["srv_macos", "prj_wt_a"])), true);
});

test("folds worktree project into primary by mainRepoRoot even without a shared remote projectKey", () => {
  const hostsProjects = new Map<string, readonly HostProjectEntry[]>([
    [
      "srv_macos",
      [
        { projectId: "prj_local", projectKey: "local:/Users/fidelix/dev/scratch", rootPath: "/Users/fidelix/dev/scratch" },
        {
          projectId: "prj_local_wt",
          projectKey: "local:/Users/fidelix/.paseo/worktrees/abc/task-1",
          rootPath: "/Users/fidelix/.paseo/worktrees/abc/task-1",
        },
      ],
    ],
  ]);
  const worktreeMainRoots = new Map<string, ReadonlyMap<string, string>>([
    ["srv_macos", new Map([["prj_local_wt", "/Users/fidelix/dev/scratch"]])],
  ]);

  const { identities } = computeProjectIdentities(hostsProjects, worktreeMainRoots);

  assert.equal(identities.get(JSON.stringify(["srv_macos", "prj_local"])), "local:/Users/fidelix/dev/scratch");
  assert.equal(identities.get(JSON.stringify(["srv_macos", "prj_local_wt"])), "local:/Users/fidelix/dev/scratch");
});

test("folds worktree-only host projects into the shared remote key", () => {
  const shared = "remote:gitlab.housecalldev.com/ai-factory/ai-factory";
  const hostsProjects = new Map<string, readonly HostProjectEntry[]>([
    [
      "srv_macos",
      [
        {
          projectId: "prj_wt",
          projectKey: shared,
          rootPath: "/Users/fidelix/.paseo/worktrees/0mr15ggs/score-3656",
        },
      ],
    ],
    [
      "srv_linux",
      [{ projectId: "prj_linux", projectKey: shared, rootPath: "/home/fidelix/dev/ai-factory" }],
    ],
  ]);

  const { identities, worktreeProjectKeys } = computeProjectIdentities(hostsProjects);

  assert.equal(identities.get(JSON.stringify(["srv_macos", "prj_wt"])), shared);
  assert.equal(identities.get(JSON.stringify(["srv_linux", "prj_linux"])), shared);
  assert.equal(worktreeProjectKeys.has(JSON.stringify(["srv_macos", "prj_wt"])), true);
});

test("an external Git worktree keeps the primary project merged across hosts", () => {
  const projectKey = "remote:github.com/acme/storefront";
  const main = { projectId: "main", projectKey, rootPath: "/dev/storefront" };
  const ios = { projectId: "ios", projectKey, rootPath: "/storefront-task-ios" };
  const checkout = { isPaseoOwnedWorktree: false, mainRepoRoot: main.rootPath + "/" };
  const owner = worktreeOwnerRoot(ios.rootPath, checkout);
  assert.equal(owner, main.rootPath);
  assert.equal(worktreeOwnerRoot(main.rootPath, checkout), null);
  assert.equal(worktreeOwnerRoot(ios.rootPath, { mainRepoRoot: null }), null);

  const hosts = new Map([
    ["mac", [main, ios]],
    ["linux", [{ ...main, rootPath: "/home/ubuntu/dev/storefront" }]],
  ]);
  const { identities, worktreeProjectKeys } = computeProjectIdentities(
    hosts, new Map([["mac", new Map([[ios.projectId, owner]])]]),
  );
  for (const ref of [["mac", "main"], ["mac", "ios"], ["linux", "main"]]) {
    assert.equal(identities.get(JSON.stringify(ref)), projectKey);
  }
  assert.deepEqual([...worktreeProjectKeys], [JSON.stringify(["mac", "ios"])]);
});
