import assert from "node:assert/strict";
import test from "node:test";
import type { PluginPaseoApi, WorkspaceRef } from "@getpaseo/plugin/client";
import { archiveOne, ArchiveWarning } from "./client/archive";
import { archiveMany } from "./client/archive-many";
import { archiveInRow, archiveStateOf } from "./client/archive-state";
import { archiveWorkspaceWithDescendants } from "./client/hierarchy-actions";
import type { SidebarForestNode } from "./client/use-project-forest";

function node(id: string, hostId: string, children: SidebarForestNode[] = []) {
  const key = hostId + "/" + id;
  const reference: WorkspaceRef = { kind: "workspace", key, hostId, id };
  return {
    workspace: { id, hostId, key, reference, title: id, urgency: "idle" },
    children,
  } as unknown as SidebarForestNode;
}
const child = node("child", "aws");
const root = node("root", "mac", [child, node("child", "mac")]);
const dirty = "1 file has uncommitted changes that will be deleted.";

function mockApi(warn = false) {
  const calls: string[] = [];
  const api = {
    workspaces: {
      ref: (ref: WorkspaceRef) => ({
        archive: async (options?: { force?: boolean }) => {
          calls.push(ref.key + (options?.force ? " force" : ""));
          if (warn && !options?.force) return { error: dirty, archivedAt: null, warnings: [{ message: dirty }] };
          return { error: null, archivedAt: "2026-12-20" };
        },
      }),
    },
  } as unknown as PluginPaseoApi;
  return { api, calls };
}

async function warning(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    assert.ok(error instanceof ArchiveWarning);
    return error;
  }
  throw new Error("Expected a blocked archive");
}

test("tree retry rechecks the selection and forces only the warned workspace on the right host", async (t) => {
  const store = globalThis as Record<string, unknown>;
  const previous = store.__paseoHostRuntimeStore;
  t.after(() => {
    if (previous === undefined) delete store.__paseoHostRuntimeStore;
    else store.__paseoHostRuntimeStore = previous;
  });
  let message = dirty;
  let error: string | null = null;
  store.__paseoHostRuntimeStore = {
    getClient: (hostId: string) => ({
      getLastServerInfoMessage: () => ({ features: { workspaceArchiveWarnings: true } }),
      inspectWorkspaceArchive: async (ids: string[]) => ({
        results: ids.map((workspaceId) => ({ workspaceId, error, warnings: hostId === "aws" ? [{ message }] : [] })),
      }),
    }),
  };
  const { api, calls } = mockApi();
  const run = (retry?: ArchiveWarning, tree = root) => archiveWorkspaceWithDescendants(api, tree, new Map(), retry);
  const first = await warning(run());
  assert.match(first.message, /uncommitted/);
  await warning(run(first, node("root", "mac", [child])));
  message = "2 files have uncommitted changes.";
  const changed = await warning(run(first));
  error = "offline";
  await assert.rejects(run(changed), /offline/);
  assert.deepEqual(calls, []);
  error = null;
  const result = await run(changed);
  assert.equal(result.archived, 3);
  assert.deepEqual(calls, ["aws/child force", "mac/child", "mac/root"]);
});

test("archive-time warnings are scoped to the original host and cannot force a different action", async () => {
  const { calls, api } = mockApi(true);
  const first = await warning(archiveOne(api, child.workspace.reference));
  await warning(archiveOne(api, root.workspace.reference, first));
  await warning(archiveWorkspaceWithDescendants(api, root, new Map(), first));
  assert.ok(calls.every((call) => !call.includes("force")));
  await archiveOne(api, child.workspace.reference, first);
  assert.equal(calls.at(-1), "aws/child force");
});

test("bulk retries carry warnings only on the returned failures", async () => {
  const { calls, api } = mockApi(true);
  const targets = [{ ref: child.workspace.reference, title: "child" }];
  const failed = await archiveMany(api, targets, () => {});
  assert.equal(failed.archived, 0);
  assert.equal((await archiveMany(api, failed.failures, () => {})).archived, 1);
  assert.equal((await archiveMany(api, targets, () => {})).archived, 0);
  assert.equal(calls.filter((call) => call.includes("force")).length, 1);
});

test("a row shows progress, waits on a warning, and forces only once accepted", async () => {
  const { calls, api } = mockApi(true);
  const errors: string[] = [];
  const target = { ref: child.workspace.reference, title: "child" };
  const state = () => archiveStateOf(target.ref.key);
  const first = archiveInRow(api, target, (message) => errors.push(message));
  assert.equal(state()?.phase, "archiving");
  await archiveInRow(api, target, (message) => errors.push(message));
  await first;
  assert.deepEqual(calls, ["aws/child"]);
  const blocked = state();
  assert.ok(blocked?.phase === "blocked");
  assert.equal(blocked.warning.message, dirty);
  await archiveInRow(api, { ...target, warning: blocked.warning }, (message) => errors.push(message));
  assert.equal(state(), undefined);
  assert.equal(calls.at(-1), "aws/child force");
  assert.deepEqual(errors, []);
});
