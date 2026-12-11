import assert from "node:assert/strict";
import test from "node:test";
import {
  CROSS_DOMAIN_NEST_DX,
  domainWorkspaceDropTarget,
  workspaceDropTarget,
  type DomainTreeRow,
  type DomainZone,
  type Span,
  type TreeRow,
} from "./client/drop-target";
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

test("domainWorkspaceDropTarget handles headers, 1-row domains, collapsed/empty zones, cross-domain moves, and same-domain boundaries", () => {
  const zones: DomainZone[] = [
    // Unassigned section (no header): 1 row u1 (0..40)
    {
      domainId: null,
      label: "Unassigned",
      headerSpan: null,
      sectionSpan: { y: 0, height: 40 },
      headerOnly: false,
    },
    // Domain A ("People"): header (40..72) + two rows p1 (72..112), p2 (112..152)
    {
      domainId: "people",
      label: "People",
      headerSpan: { y: 40, height: 32 },
      sectionSpan: { y: 40, height: 112 },
      headerOnly: false,
    },
    // Domain B ("VMS", 1-row domain): header (152..184) + one row v1 (184..224)
    {
      domainId: "vms",
      label: "VMS",
      headerSpan: { y: 152, height: 32 },
      sectionSpan: { y: 152, height: 72 },
      headerOnly: false,
    },
    // Collapsed Domain C ("Billing"): header only (224..256)
    {
      domainId: "billing",
      label: "Billing",
      headerSpan: { y: 224, height: 32 },
      sectionSpan: { y: 224, height: 32 },
      headerOnly: true,
    },
    // Empty saved domain in bottom tray ("Mobile"): 264..296
    {
      domainId: "mobile",
      label: "Mobile",
      headerSpan: null,
      sectionSpan: { y: 264, height: 32 },
      headerOnly: true,
    },
  ];
  const rows: DomainTreeRow[] = [
    { key: "u1", parentKey: null, depth: 0, domainId: null },
    { key: "p1", parentKey: null, depth: 0, domainId: "people" },
    { key: "p2", parentKey: null, depth: 0, domainId: "people" },
    { key: "v1", parentKey: null, depth: 0, domainId: "vms" },
  ];
  const spans: Record<string, Span> = {
    u1: { y: 0, height: 40 },
    p1: { y: 72, height: 40 },
    p2: { y: 112, height: 40 },
    v1: { y: 184, height: 40 },
  };
  const rowAt = (key: string) => spans[key] ?? null;

  // 1. Dragging from Unassigned over EVERY part of the 1-row VMS domain (header, top, center, bottom of v1)
  // lands cleanly in VMS without accidentally nesting under v1 or leaking into Billing.
  for (const pointer of [168, 186, 204, 222]) {
    const target = domainWorkspaceDropTarget({
      zones,
      rows,
      rowAt,
      pointer,
      draggedDomainId: null,
      draggedDepth: 0,
      dx: 0,
    });
    assert.equal(target?.kind, "domain");
    if (target?.kind === "domain") {
      assert.equal(target.domainId, "vms");
      assert.equal(target.willDetach, false);
    }
  }

  // 2. Deliberately pulling right (dx >= CROSS_DOMAIN_NEST_DX) over v1 allows explicit nesting under v1.
  const crossNest = domainWorkspaceDropTarget({
    zones,
    rows,
    rowAt,
    pointer: 204,
    draggedDomainId: null,
    draggedDepth: 0,
    dx: CROSS_DOMAIN_NEST_DX,
  });
  assert.equal(crossNest?.kind, "nest");
  if (crossNest?.kind === "nest") {
    assert.equal(crossNest.parentKey, "v1");
  }

  // 3. Collapsed domain header and empty bottom-tray domain chip are both first-class drop targets.
  const collapsedDrop = domainWorkspaceDropTarget({
    zones,
    rows,
    rowAt,
    pointer: 240,
    draggedDomainId: "people",
    draggedDepth: 0,
    dx: 0,
  });
  assert.equal(collapsedDrop?.kind, "domain");
  if (collapsedDrop?.kind === "domain") assert.equal(collapsedDrop.domainId, "billing");

  const emptyTrayDrop = domainWorkspaceDropTarget({
    zones,
    rows,
    rowAt,
    pointer: 280,
    draggedDomainId: "people",
    draggedDepth: 0,
    dx: 0,
  });
  assert.equal(emptyTrayDrop?.kind, "domain");
  if (emptyTrayDrop?.kind === "domain") assert.equal(emptyTrayDrop.domainId, "mobile");

  // 4. Dragging a workspace from People back up onto Unassigned targets Unassigned (`domainId: null`).
  const backToUnassigned = domainWorkspaceDropTarget({
    zones,
    rows,
    rowAt,
    pointer: 20,
    draggedDomainId: "people",
    draggedDepth: 0,
    dx: 0,
  });
  assert.equal(backToUnassigned?.kind, "domain");
  if (backToUnassigned?.kind === "domain") assert.equal(backToUnassigned.domainId, null);

  // 5. Dropping at the bottom of People (same domain) stays in People with beforeKey=null — NEVER teleports to VMS!
  const bottomOfPeople = domainWorkspaceDropTarget({
    zones,
    rows,
    rowAt,
    pointer: 148,
    draggedDomainId: "people",
    draggedDepth: 0,
    dx: 0,
  });
  assert.equal(bottomOfPeople?.kind, "place");
  if (bottomOfPeople?.kind === "place") {
    assert.equal(bottomOfPeople.domainId, "people");
    assert.equal(bottomOfPeople.beforeKey, null);
    assert.equal(bottomOfPeople.parentKey, null);
  }

  // 6. Dropping a root onto its OWN domain header is a no-op (`null`).
  const ownHeaderAsRoot = domainWorkspaceDropTarget({
    zones,
    rows,
    rowAt,
    pointer: 56,
    draggedDomainId: "people",
    draggedDepth: 0,
    dx: 0,
  });
  assert.equal(ownHeaderAsRoot, null);

  // 7. Dropping a NESTED child (depth=1) onto its OWN domain header OR another domain detaches it (`willDetach: true`).
  const ownHeaderAsChild = domainWorkspaceDropTarget({
    zones,
    rows,
    rowAt,
    pointer: 56,
    draggedDomainId: "people",
    draggedDepth: 1,
    dx: 0,
  });
  assert.equal(ownHeaderAsChild?.kind, "domain");
  if (ownHeaderAsChild?.kind === "domain") {
    assert.equal(ownHeaderAsChild.domainId, "people");
    assert.equal(ownHeaderAsChild.willDetach, true);
  }
});
