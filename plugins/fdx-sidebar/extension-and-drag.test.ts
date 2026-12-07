import assert from "node:assert/strict";
import test from "node:test";
import { workspaceDropTarget, type Span, type TreeRow } from "./client/drop-target";
import { computeCenteredScrollY, computeOffscreen } from "./client/jump-to-active";
import {
  FDX_SIDEBAR_API_SYMBOL,
  FDX_SIDEBAR_API_VERSION,
  getFdxSidebarApi,
} from "./shared/extension-api";
import { EMPTY_TREE, setExpanded } from "./shared/tree";

test("FDX Sidebar Extension API v1 singleton is idempotent, ordered, and hot-reload safe", () => {
  // Clean slate for test isolation.
  delete (globalThis as Record<PropertyKey, unknown>)[FDX_SIDEBAR_API_SYMBOL];

  const api1 = getFdxSidebarApi();
  const api2 = getFdxSidebarApi();
  assert.strictEqual(api1, api2);
  assert.equal(api1.apiVersion, FDX_SIDEBAR_API_VERSION);

  let notifications = 0;
  const unsub = api1.subscribe(() => {
    notifications += 1;
  });

  const disposeB = api1.registerWorkspaceAction({
    id: "b",
    order: 20,
    label: "Second",
    onSelect: () => {},
  });
  const disposeA = api1.registerWorkspaceAction({
    id: "a",
    order: 10,
    label: "First",
    onSelect: () => {},
  });

  assert.deepEqual(
    api1.getSnapshot().workspaceActions.map((a) => a.id),
    ["a", "b"],
  );
  assert.equal(notifications, 2);

  // Hot-reload replacement of "a" should not be wiped when stale disposer runs.
  const disposeAReloaded = api1.registerWorkspaceAction({
    id: "a",
    order: 30,
    label: "First Reloaded",
    onSelect: () => {},
  });
  disposeA();
  assert.deepEqual(
    api1.getSnapshot().workspaceActions.map((a) => a.id),
    ["b", "a"],
  );

  // notifyChange bumps snapshot version and notifies listeners without re-registering.
  const versionBefore = api1.getSnapshot().version;
  api1.notifyChange();
  assert.equal(api1.getSnapshot().version, versionBefore + 1);

  disposeB();
  disposeAReloaded();
  unsub();
  assert.equal(api1.getSnapshot().workspaceActions.length, 0);
});

test("workspaceDropTarget enforces maxDepth=3 and respects dragged subtree height", () => {
  const rows: TreeRow[] = [
    { key: "r", parentKey: null, depth: 0 },
    { key: "c1", parentKey: "r", depth: 1 },
    { key: "g1", parentKey: "c1", depth: 2 },
  ];
  const spans: Record<string, Span> = {
    r: { y: 0, height: 40 },
    c1: { y: 40, height: 40 },
    g1: { y: 80, height: 40 },
  };
  const rowAt = (key: string) => spans[key] ?? null;

  // Center of g1 (depth 2): nesting a leaf under depth 2 would create depth 3 >= maxDepth(3), so it falls back to place!
  const dropOnGrandchild3 = workspaceDropTarget(rows, rowAt, 100, 0, 0, 3, 0);
  assert.equal(dropOnGrandchild3?.kind, "place");
  if (dropOnGrandchild3?.kind === "place") {
    assert.ok(dropOnGrandchild3.depth <= 2);
  }

  // With maxDepth=4, nesting a leaf under g1 (depth 2 -> lands at depth 3 < 4) IS allowed!
  const dropOnGrandchild4 = workspaceDropTarget(rows, rowAt, 100, 0, 0, 4, 0);
  assert.equal(dropOnGrandchild4?.kind, "nest");
  if (dropOnGrandchild4?.kind === "nest") {
    assert.equal(dropOnGrandchild4.parentKey, "g1");
  }

  // Dragging a parent with 1 level of children (subtreeHeight=1) onto c1 (depth 1) with maxDepth=3:
  // would place dragged at depth 2 and its child at depth 3 >= 3 -> prevented!
  const dropSubtreeOnChild3 = workspaceDropTarget(rows, rowAt, 60, 0, 0, 3, 1);
  assert.equal(dropSubtreeOnChild3?.kind, "place");
  if (dropSubtreeOnChild3?.kind === "place") {
    assert.ok(dropSubtreeOnChild3.depth <= 1);
  }

  // Dragging that same subtree (subtreeHeight=1) onto root r (depth 0) with maxDepth=3 -> allowed (depth 1 + child at 2 < 3)!
  const dropSubtreeOnRoot3 = workspaceDropTarget(rows, rowAt, 20, 0, 0, 3, 1);
  assert.equal(dropSubtreeOnRoot3?.kind, "nest");
  if (dropSubtreeOnRoot3?.kind === "nest") {
    assert.equal(dropSubtreeOnRoot3.parentKey, "r");
  }
});

test("computeOffscreen and computeCenteredScrollY account for sticky topInset", () => {
  const row = { top: 160, height: 40, viewport: 600 };

  // Visible right below a 100px sticky ProjectSwitcher at scrollY=0 (center=180 >= 100).
  assert.equal(computeOffscreen(row, 0, 100), null);
  // Scrolled just enough to slide behind the 100px sticky switcher (center=180 < 90 + 100).
  assert.equal(computeOffscreen(row, 90, 100), "above");
  // Same row without a sticky inset (e.g. Pinned row above the switcher) is still in view.
  assert.equal(computeOffscreen({ top: 36, height: 40, viewport: 600 }, 0, 0), null);
  // Row below viewport bottom.
  assert.equal(computeOffscreen({ top: 700, height: 40, viewport: 600 }, 50, 100), "below");

  // Centering places the row in the middle of the visible band below topInset.
  assert.equal(computeCenteredScrollY({ top: 500, height: 40, viewport: 600 }, 100), 170);
  // Clamps at 0 for rows near the top.
  assert.equal(computeCenteredScrollY(row, 100), 0);
});

test("tree setExpanded tracks collapsedAgents and collapsedWorkspaces cleanly", () => {
  const collapsedAgent = setExpanded(EMPTY_TREE, "agents", "ag_1", false, 100);
  assert.equal(collapsedAgent.collapsedAgents.ag_1, 100);
  assert.equal(collapsedAgent.agents.ag_1, undefined);

  const reExpandedAgent = setExpanded(collapsedAgent, "agents", "ag_1", true, 200);
  assert.equal(reExpandedAgent.collapsedAgents.ag_1, undefined);
  assert.equal(reExpandedAgent.agents.ag_1, 200);

  const expandedWorkspace = setExpanded(EMPTY_TREE, "workspaces", "wks_1", true, 300);
  assert.equal(expandedWorkspace.workspaces.wks_1, 300);
  assert.equal(expandedWorkspace.collapsedWorkspaces.wks_1, undefined);
});
