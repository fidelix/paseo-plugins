import assert from "node:assert/strict";
import test from "node:test";
import type { PluginPaseoApi, WorkspaceRef } from "@getpaseo/plugin/client";
import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import { archiveMany } from "./client/archive-many";
import { archiveWorkspacePromoteChildren, archiveWorkspaceWithDescendants } from "./client/hierarchy-actions";
import type { SidebarForestNode } from "./client/use-project-forest";
import { matchesFilters, NO_PROJECT } from "./shared/filters";
import { orderRoots } from "./shared/order-roots";
import { forestChanged } from "./client/forest-changes";
import type { WorkspaceDescriptor } from "./client/workspace-descriptors";

function node(id: string, hostId: string, children: SidebarForestNode[] = [], running = false) {
  const key = hostId + "/" + id;
  const reference: WorkspaceRef = { kind: "workspace", key, hostId, id };
  return {
    workspace: { id, title: id, hostId, key, reference, urgency: running ? "running" : "idle" },
    children,
  } as unknown as SidebarForestNode;
}
function client(events: string[], blocked = "") {
  return {
    workspaces: {
      ref: (ref: WorkspaceRef) => ({
        archive: async (...args: unknown[]) => {
          assert.deepEqual(args, []);
          events.push("archive " + ref.key);
          return { archivedAt: blocked === ref.key ? null : "2026-12-20", error: null };
        },
        setMetadata: async (patch: unknown) => events.push("metadata " + ref.key + " " + JSON.stringify(patch)),
      }),
    },
  } as unknown as PluginPaseoApi;
}
const live = node("running", "linux", [], true);
const idle = node("idle", "mac", [live]);

test("null archive timestamp without an error never counts as success or detaches children", async () => {
  const events: string[] = [];
  const api = client(events, idle.workspace.key);
  await assert.rejects(archiveWorkspacePromoteChildren(api, idle), /did not confirm/);
  assert.deepEqual(events, ["archive mac/idle"]);
  const outcome = await archiveMany(api, [{ ref: idle.workspace.reference, title: "Idle" }], () => {});
  assert.equal(outcome.archived, 0);
  assert.equal(outcome.failures[0]?.ref.key, "mac/idle");
});

test("cross-host descendant is reparented only after the host confirms its parent", async () => {
  const events: string[] = [];
  const root = node("root", "aws", [idle], true);
  const result = await archiveWorkspaceWithDescendants(client(events), root, new Map());
  assert.deepEqual(result, { archived: 1, skippedRunning: 2 });
  assert.equal(events[0], "archive mac/idle");
  assert.match(events[1]!, /metadata linux\/running .*root/);
  assert.match(events[1]!, /aws/);
});

test("preflight groups shared worktrees by host and a blocked parent prevents all tree mutations", async () => {
  const events: string[] = [];
  const inspected: string[][] = [];
  const host = globalThis as Record<string, unknown>;
  const saved = host.__paseoHostRuntimeStore;
  host.__paseoHostRuntimeStore = {
    getClient: (hostId: string) => ({
      getLastServerInfoMessage: () => ({ features: { workspaceArchiveWarnings: true } }),
      inspectWorkspaceArchive: async (ids: string[]) => {
        inspected.push([hostId, ...ids]);
        return {
          results: ids.map((workspaceId) => ({
            workspaceId,
            warnings: workspaceId === "root" ? [{ plugin: { name: "Preview" }, message: "still active" }] : [],
            error: null,
          })),
        };
      },
    }),
  };
  try {
    const root = node("root", "mac", [idle, node("idle", "aws")]);
    await assert.rejects(archiveWorkspaceWithDescendants(client(events), root, new Map()), /Preview: still active/);
    assert.deepEqual(events, []);
    assert.deepEqual(inspected, [
      ["mac", "idle", "root"],
      ["aws", "idle"],
    ]);
  } finally {
    if (saved === undefined) delete host.__paseoHostRuntimeStore;
    else host.__paseoHostRuntimeStore = saved;
  }
});

test("partial archive records committed progress and does not detach a blocked parent's surviving child", async () => {
  const events: string[] = [];
  const root = node("root", "mac", [node("first", "aws"), live]);
  await assert.rejects(archiveWorkspaceWithDescendants(client(events, "mac/root"), root, new Map()), /1\/2 archived/);
  assert.deepEqual(events, ["archive aws/first", "archive mac/root"]);
});

test("ungrouped ordering respects manual slots, ignores child refs and never loses a newly arrived root", () => {
  const roots = ["a", "b", "c", "d"].map((key) => ({ workspace: { key, projectKey: key === "b" ? "B" : "A" } }));
  const refs = ["c", "child", "b", "a"].map((key) => ({ key }));
  assert.deepEqual(
    orderRoots(roots, refs, {}).map((r) => r.workspace.key),
    ["c", "b", "a", "d"]
  );
  assert.deepEqual(
    orderRoots(roots, refs, { A: ["a", "c"] }).map((r) => r.workspace.key),
    ["a", "b", "c", "d"]
  );
});

test("projectless filter is host-aware and never matches a real project", () => {
  const ws = { hostId: "mac", project: null, labels: [] } as unknown as PluginWorkspaceSnapshot;
  const filters = { hosts: ["mac"], labels: [], projects: [NO_PROJECT] };
  assert.equal(matchesFilters(ws, filters), true);
  assert.equal(matchesFilters(ws, { ...filters, hosts: ["aws"] }), false);
  assert.equal(matchesFilters(ws, { ...filters, projects: ["storefront"] }), false);
});

test("Git statistics do not invalidate the workspace tree, while a changed branch or parent does", () => {
  const ws = { metadata: { tag: "x" }, gitRuntime: { currentBranch: "feature" } } as unknown as WorkspaceDescriptor;
  assert.equal(
    forestChanged(ws, {
      ...ws,
      metadata: { tag: "x" },
      diffStat: { additions: 9, deletions: 2 },
    } as WorkspaceDescriptor),
    false
  );
  assert.equal(forestChanged(ws, { ...ws, parentWorkspaceId: "p" }), true);
  assert.equal(
    forestChanged(ws, { ...ws, gitRuntime: { ...ws.gitRuntime, currentBranch: "main" } } as WorkspaceDescriptor),
    true
  );
});

test("priority includes Grill overrides, while status-change sorting ignores prompt age and handles missing dates", async () => {
  const { workspaceSort } = await import("./client/workspace-sort");
  const { sidebarIndicator } = await import("./client/workspace-status");
  const rows = ["old", "recent", "missing"].map(
    (key, index) =>
      ({
        ref: { key },
        indicator: "done",
        name: key,
        id: key,
        hostId: "mac",
        projectDisplayName: null,
        statusEnteredAt: ["2026-12-15", "2026-12-19", null][index],
        lastPromptAt: ["2026-12-15", "2026-12-01", null][index],
      } as unknown as PluginWorkspaceSnapshot)
  );
  const state = sidebarIndicator(new Set(["missing"]));
  assert.equal([...rows].sort(workspaceSort("priority", state))[0]?.id, "missing");
  assert.deepEqual(
    [...rows].sort(workspaceSort("statusChange", state)).map((row) => row.id),
    ["recent", "old", "missing"]
  );
  assert.equal([...rows].sort(workspaceSort("lastActivity", state))[0]?.id, "old");
});

test("retained folders surface only after confirmed success, with host, path and reason", async () => {
  const { archiveOne, retainedFolders } = await import("./client/archive");
  const directoryLeftBehind = { path: "/repo/work", reason: "Uncommitted changes" };
  const api = {
    workspaces: {
      ref: () => ({
        archive: async () => ({
          archivedAt: "2026-12-20",
          error: null,
          directoryLeftBehind,
        }),
      }),
    },
  } as unknown as PluginPaseoApi;
  await archiveOne(api, idle.workspace.reference);
  await archiveOne(api, idle.workspace.reference);
  assert.deepEqual(retainedFolders.read(), [{ hostId: "mac", ...directoryLeftBehind }]);
  retainedFolders.dismiss(retainedFolders.read()[0]!);
  assert.equal(retainedFolders.read().length, 0);
});
