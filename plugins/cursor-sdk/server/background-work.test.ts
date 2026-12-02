import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { CursorBackgroundWork } from "../shared/background-work.js";
// @ts-expect-error: node --test resolves the TypeScript source directly.
import { createBackgroundWorkInventory, trackCursorBackgroundWork } from "./background-work.ts";

test("publishes only SDK-managed running shells and clears them as the executor settles", () => {
  const snapshots: unknown[] = [];
  const tracker = trackCursorBackgroundWork((jobs) => snapshots.push(jobs));
  const work = { id: "1234", kind: "shell", state: "running", metadata: { title: " Build preview ", cwd: "/repo" } };
  assert.equal(tracker.active, false);
  tracker.registry.upsertWork(work);
  tracker.registry.upsertWork(work);
  tracker.registry.upsertWork({ ...work, kind: "other" });
  assert.equal(tracker.active, true);
  assert.deepEqual(snapshots, [[{ id: "1234", title: "Build preview", cwd: "/repo" }]]);
  tracker.registry.clearWork("old");
  tracker.registry.clearWork("1234");
  tracker.registry.clearWork("1234");
  assert.equal(tracker.active, false);
  assert.deepEqual(snapshots.at(-1), []);
  assert.equal(snapshots.length, 2);
});

test("clears jobs on close and ignores late SDK callbacks from the old runtime", () => {
  const snapshots: unknown[] = [];
  const tracker = trackCursorBackgroundWork((jobs) => snapshots.push(jobs));
  const work = { id: "1", kind: "shell", state: "running" };
  tracker.registry.upsertWork(work);
  tracker.close();
  tracker.registry.upsertWork(work);
  tracker.registry.clearWork(work.id);
  assert.equal(tracker.active, false);
  assert.deepEqual(snapshots, [[{ id: "1", title: "Background shell" }], []]);
});

test("a subscriber gets current jobs, scoped to the workspace and agent across runtime replacements", () => {
  const inventory = createBackgroundWorkInventory();
  const old = { agentId: "a", workspaceId: "w", sessionId: "old", jobs: [{ id: "1", title: "Old job" }] };
  const current = { ...old, sessionId: "new", jobs: [{ id: "1", title: "New job" }] };
  inventory.update(old);
  const snapshots: CursorBackgroundWork[] = [];
  const stop = inventory.subscribe((snapshot) => snapshots.push(snapshot));
  assert.equal(snapshots.at(-1)?.[0]?.jobs[0]?.id, "old/1");
  inventory.update(current);
  inventory.update({ ...old, jobs: [] });
  assert.deepEqual(snapshots.at(-1), [{ agentId: "a", workspaceId: "w", jobs: [{ id: "new/1", title: "New job" }] }]);
  inventory.update({ ...current, jobs: [] });
  assert.deepEqual(snapshots.at(-1), []);
  stop();
  inventory.update(old);
  assert.equal(snapshots.length, 4);
});

test("the pinned Cursor executor forwards real shell launches, handoffs and cleanup to the registry", () => {
  const require = createRequire(import.meta.url);
  const directory = path.dirname(require.resolve("@cursor/sdk"));
  const executor = readdirSync(directory)
    .filter((file) => /^\d+\.js$/.test(file))
    .map((file) => readFileSync(path.join(directory, file), "utf8"))
    .find((source) => source.includes("registerShellWork"));
  assert.ok(executor, "Cursor SDK background shell manager no longer exists");
  assert.match(executor, /\blocalResourceProviderOptions\b/);
  assert.match(executor, /\.backgroundWorkRegistry\?\.upsertWork\(/);
  assert.match(executor, /\.backgroundWorkRegistry\?\.clearWork\(/);
  assert.match(executor, /async spawn\(.{0,400}\.registerShellWork\(/);
  assert.match(executor, /async adopt\(.{0,400}\.registerShellWork\(/);
});
