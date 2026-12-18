import assert from "node:assert/strict";
import test from "node:test";
import type { ForestWorkspaceInput } from "./shared/forest";
import {
  buildProjectForest,
  canReparentWorkspace,
  collectDescendantNodesPostOrder,
  flattenForestNodes,
  getAncestorKeys,
  remoteWorkspaceParent,
  planArchiveWithDescendants,
} from "./shared/forest-engine";
import { buildDetachParentPatch, buildParentWorkspacePatch, buildResetParentPatch, FDX_METADATA_KEYS } from "./shared/metadata-keys";

function ws(
  id: string,
  overrides: Partial<ForestWorkspaceInput> = {},
): ForestWorkspaceInput {
  const hostId = overrides.hostId ?? "srv_1";
  const projectKey = overrides.projectKey ?? "proj_a";
  return {
    key: JSON.stringify([hostId, id]),
    id,
    hostId,
    title: overrides.title ?? `Workspace ${id}`,
    projectKey,
    projectName: overrides.projectName ?? (projectKey === "proj_a" ? "Project A" : "Project B"),
    pinned: false,
    nativeParentWorkspaceId: null,
    metadata: {},
    urgency: "idle",
    isStale: false,
    isPending: false,
    localAgentCount: 1,
    localAgentUrgent: "idle",
    ...overrides,
  };
}

test("resolves native parenting, explicit fdx.parentWorkspaceId, and fdx.detached", () => {
  const root = ws("root");
  const nativeChild = ws("native", { nativeParentWorkspaceId: "root" });
  const detachedChild = ws("detached", {
    nativeParentWorkspaceId: "root",
    metadata: { [FDX_METADATA_KEYS.detached]: true },
  });
  const overrideChild = ws("override", {
    nativeParentWorkspaceId: "detached",
    metadata: { [FDX_METADATA_KEYS.parentWorkspaceId]: "root" },
  });

  const forest = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [root, nativeChild, detachedChild, overrideChild],
  });

  assert.deepEqual(
    forest.roots.map((n) => n.workspace.id),
    ["root", "detached"],
  );
  assert.deepEqual(
    forest.roots[0].children.map((n) => n.workspace.id),
    ["native", "override"],
  );
  assert.equal(forest.roots[0].descendantCount, 2);
});

test("breaks cycles safely without dropping workspaces", () => {
  const a = ws("a", { metadata: { [FDX_METADATA_KEYS.parentWorkspaceId]: "b" } });
  const b = ws("b", { metadata: { [FDX_METADATA_KEYS.parentWorkspaceId]: "a" } });
  const self = ws("self", { metadata: { [FDX_METADATA_KEYS.parentWorkspaceId]: "self" } });

  const forest = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [a, b, self],
  });

  assert.equal(forest.nodeByKey.size, 3);
  assert.ok(forest.nodeByKey.has(a.key));
  assert.ok(forest.nodeByKey.has(b.key));
  assert.ok(forest.nodeByKey.has(self.key));
});

test("clamps deep chains to maxDepth=3 by default and allows 4 when configured", () => {
  const r = ws("r");
  const c1 = ws("c1", { nativeParentWorkspaceId: "r" });
  const c2 = ws("c2", { nativeParentWorkspaceId: "c1" });
  const c3 = ws("c3", { nativeParentWorkspaceId: "c2" });
  const c4 = ws("c4", { nativeParentWorkspaceId: "c3" });

  const forest3 = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [r, c1, c2, c3, c4],
    maxDepth: 3,
  });

  assert.equal(forest3.nodeByKey.get(r.key)?.depth, 0);
  assert.equal(forest3.nodeByKey.get(c1.key)?.depth, 1);
  assert.equal(forest3.nodeByKey.get(c2.key)?.depth, 2);
  assert.equal(forest3.nodeByKey.get(c3.key)?.depth, 2);
  assert.equal(forest3.nodeByKey.get(c4.key)?.depth, 2);

  // Clamped children attach under c1 (depth 1) right after c2 with clampedVia metadata.
  assert.deepEqual(
    forest3.nodeByKey.get(c1.key)?.children.map((n) => n.workspace.id),
    ["c2", "c3", "c4"],
  );
  assert.deepEqual(forest3.nodeByKey.get(c3.key)?.clampedVia, {
    immediateParentKey: c2.key,
    immediateParentId: "c2",
    immediateParentTitle: "Workspace c2",
    skippedLevels: 1,
  });
  assert.deepEqual(forest3.nodeByKey.get(c4.key)?.clampedVia, {
    immediateParentKey: c3.key,
    immediateParentId: "c3",
    immediateParentTitle: "Workspace c3",
    skippedLevels: 2,
  });

  const forest4 = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [r, c1, c2, c3, c4],
    maxDepth: 4,
  });

  assert.equal(forest4.nodeByKey.get(c3.key)?.depth, 3);
  assert.equal(forest4.nodeByKey.get(c3.key)?.clampedVia, null);
  assert.equal(forest4.nodeByKey.get(c4.key)?.depth, 3);
  assert.equal(forest4.nodeByKey.get(c4.key)?.clampedVia?.skippedLevels, 1);
});

test("cross-project A -> B -> B badges only first B, and B project view shows adoptedFrom", () => {
  const a = ws("a", { projectKey: "proj_a", projectName: "Project A" });
  const b1 = ws("b1", {
    projectKey: "proj_b",
    projectName: "Project B",
    nativeParentWorkspaceId: "a",
  });
  const b2 = ws("b2", {
    projectKey: "proj_b",
    projectName: "Project B",
    nativeParentWorkspaceId: "b1",
  });

  // Viewing Project A: b1 & b2 stay nested under a; only b1 gets the cross-project badge!
  const forestA = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [a, b1, b2],
  });
  assert.equal(forestA.roots.length, 1);
  assert.deepEqual(forestA.nodeByKey.get(b1.key)?.crossProjectBadge, {
    projectKey: "proj_b",
    projectName: "Project B",
  });
  assert.equal(forestA.nodeByKey.get(b2.key)?.crossProjectBadge, null);

  // Viewing Project B: b1 appears at root with adoptedFrom pointing to a; b2 stays nested under b1.
  const forestB = buildProjectForest({
    activeProjectKey: "proj_b",
    allWorkspaces: [a, b1, b2],
  });
  assert.deepEqual(
    forestB.roots.map((n) => n.workspace.id),
    ["b1"],
  );
  assert.deepEqual(forestB.roots[0].adoptedFrom, {
    parentWorkspaceKey: a.key,
    parentWorkspaceId: "a",
    parentHostId: "srv_1",
    parentTitle: "Workspace a",
    parentProjectKey: "proj_a",
    parentProjectName: "Project A",
  });
  assert.deepEqual(
    forestB.roots[0].children.map((n) => n.workspace.id),
    ["b2"],
  );
  assert.equal(forestB.roots[0].children[0].crossProjectBadge, null);
});

test("cross-domain badge shows only when nested child domain differs from parent domain", () => {
  const parent = ws("p", { metadata: { [FDX_METADATA_KEYS.domain]: "billing" } });
  const sameDomain = ws("c1", {
    nativeParentWorkspaceId: "p",
    metadata: { [FDX_METADATA_KEYS.domain]: "billing" },
  });
  const otherDomain = ws("c2", {
    nativeParentWorkspaceId: "p",
    metadata: { [FDX_METADATA_KEYS.domain]: "onboarding" },
  });

  const forest = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [parent, sameDomain, otherDomain],
  });

  assert.equal(forest.nodeByKey.get(sameDomain.key)?.crossDomainBadge, null);
  assert.deepEqual(forest.nodeByKey.get(otherDomain.key)?.crossDomainBadge, {
    domainId: "onboarding",
  });

  // Unassigned parent should not spam cross-domain badges on children that carry a domain.
  const unassignedParent = ws("unassigned");
  const childWithDomain = ws("childWithDomain", {
    nativeParentWorkspaceId: "unassigned",
    metadata: { "fdx.domain": "gear-parallel-operation" },
  });
  const unassignedForest = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [unassignedParent, childWithDomain],
  });
  assert.equal(unassignedForest.nodeByKey.get(childWithDomain.key)?.crossDomainBadge, null);
});

test("pinned parent brings descendants along and does not duplicate in roots", () => {
  const p = ws("p", { pinned: true });
  const c1 = ws("c1", { nativeParentWorkspaceId: "p" });
  const c2 = ws("c2", { nativeParentWorkspaceId: "c1" });
  const other = ws("other");

  const forest = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [p, c1, c2, other],
  });

  assert.deepEqual(
    forest.pinned.map((n) => n.workspace.id),
    ["p"],
  );
  assert.equal(forest.pinned[0].descendantCount, 2);
  assert.deepEqual(
    forest.roots.map((n) => n.workspace.id),
    ["other"],
  );
});

test("rolls up familyUrgent and familyStale across local agents and descendants", () => {
  const parent = ws("parent", { urgency: "idle", isStale: true, isPending: false });
  const staleChild = ws("staleChild", {
    nativeParentWorkspaceId: "parent",
    urgency: "idle",
    isStale: true,
    isPending: false,
  });
  const activeGrandchild = ws("activeGrandchild", {
    nativeParentWorkspaceId: "staleChild",
    urgency: "running",
    isStale: false,
    isPending: true,
  });
  const allStaleParent = ws("allStale", { urgency: "idle", isStale: true, isPending: false });
  const allStaleChild = ws("allStaleChild", {
    nativeParentWorkspaceId: "allStale",
    urgency: "idle",
    isStale: true,
    isPending: false,
  });

  const forest = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [parent, staleChild, activeGrandchild, allStaleParent, allStaleChild],
  });

  const parentNode = forest.nodeByKey.get(parent.key)!;
  assert.equal(parentNode.familyUrgent, "running");
  assert.equal(parentNode.familyStale, false);
  assert.deepEqual(parentNode.descendantStatusCounts, {
    needsInput: 0,
    failed: 0,
    running: 1,
    attention: 0,
    idle: 1,
    total: 2,
  });

  const staleNode = forest.nodeByKey.get(allStaleParent.key)!;
  assert.equal(staleNode.familyUrgent, "idle");
  assert.equal(staleNode.familyStale, true);
});

test("computes Orca lineage guides (rails, tee/elbow, downward stem)", () => {
  const root = ws("root");
  const c1 = ws("c1", { nativeParentWorkspaceId: "root" });
  const g1 = ws("g1", { nativeParentWorkspaceId: "c1" });
  const c2 = ws("c2", { nativeParentWorkspaceId: "root" });

  const expanded = new Set([root.key, c1.key]);
  const forest = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [root, c1, g1, c2],
    expandedChildrenKeys: expanded,
  });

  assert.deepEqual(forest.nodeByKey.get(root.key)?.guides, {
    rails: [],
    connector: "none",
    hasDownwardStem: true,
  });
  assert.deepEqual(forest.nodeByKey.get(c1.key)?.guides, {
    rails: [],
    connector: "tee",
    hasDownwardStem: true,
  });
  assert.deepEqual(forest.nodeByKey.get(g1.key)?.guides, {
    rails: [true],
    connector: "elbow",
    hasDownwardStem: false,
  });
  assert.deepEqual(forest.nodeByKey.get(c2.key)?.guides, {
    rails: [],
    connector: "elbow",
    hasDownwardStem: false,
  });

  // Collapsed root removes downward stem and skips children in flattenForestNodes.
  const collapsedForest = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [root, c1, g1, c2],
    expandedChildrenKeys: new Set(),
  });
  assert.equal(collapsedForest.nodeByKey.get(root.key)?.guides.hasDownwardStem, false);
  assert.deepEqual(
    flattenForestNodes(collapsedForest.roots, () => false).map((n) => n.workspace.id),
    ["root"],
  );
});

test("helpers: getAncestorKeys, post-order descendants, and canReparentWorkspace", () => {
  const r = ws("r");
  const c = ws("c", { nativeParentWorkspaceId: "r" });
  const g = ws("g", { nativeParentWorkspaceId: "c" });
  const standalone = ws("s");
  const otherHost = ws("oh", { hostId: "srv_2" });

  const forest = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [r, c, g, standalone, otherHost],
    maxDepth: 3,
  });

  assert.deepEqual(getAncestorKeys(forest, g.key), [r.key, c.key]);
  assert.deepEqual(
    collectDescendantNodesPostOrder(forest.nodeByKey.get(r.key)!).map((n) => n.workspace.id),
    ["g", "c"],
  );

  // Cycle prevented: r cannot reparent under its descendant g.
  assert.equal(canReparentWorkspace(forest, r.key, g.key, 3), false);
  // Max depth prevented: standalone (height 0) cannot reparent under g (depth 2) when maxDepth=3.
  assert.equal(canReparentWorkspace(forest, standalone.key, g.key, 3), false);
  // Allowed when maxDepth=4.
  assert.equal(canReparentWorkspace(forest, standalone.key, g.key, 4), true);
  // Allowed under c (depth 1 -> child lands at depth 2 < 3).
  assert.equal(canReparentWorkspace(forest, standalone.key, c.key, 3), true);
  // Cross-host reparenting uses the host-qualified key.
  assert.equal(canReparentWorkspace(forest, standalone.key, otherHost.key, 3), true);
  // Detach to root always allowed.
  assert.equal(canReparentWorkspace(forest, g.key, null, 3), true);
});

test("planArchiveWithDescendants skips running workspaces, promotes survivors, and respects sidebar hierarchy", () => {
  // Parent P (idle) has:
  // - childA (idle) -> grandchildA1 (running)
  // - childB (running) -> grandchildB1 (idle)
  // - childC (idle)
  // - draggedOut (idle, native parent = P, but detached via fdx.detached = true)
  // - reparentedOut (idle, native parent = P, but moved under otherRoot via fdx.parentWorkspaceId)
  // - pinnedOut (idle, native parent = P, but pinned into Pinned section)
  const parent = ws("p");
  const childA = ws("a", { nativeParentWorkspaceId: "p" });
  const grandchildA1 = ws("a1", { nativeParentWorkspaceId: "a", urgency: "running" });
  const childB = ws("b", { nativeParentWorkspaceId: "p", urgency: "running" });
  const grandchildB1 = ws("b1", { nativeParentWorkspaceId: "b" });
  const childC = ws("c", { nativeParentWorkspaceId: "p" });
  const draggedOut = ws("dragged", {
    nativeParentWorkspaceId: "p",
    metadata: { [FDX_METADATA_KEYS.detached]: true },
  });
  const otherRoot = ws("other");
  const reparentedOut = ws("reparented", {
    nativeParentWorkspaceId: "p",
    metadata: { [FDX_METADATA_KEYS.parentWorkspaceId]: "other" },
  });
  const pinnedOut = ws("pinned", {
    nativeParentWorkspaceId: "p",
    pinned: true,
  });

  const forest = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [
      parent,
      childA,
      grandchildA1,
      childB,
      grandchildB1,
      childC,
      draggedOut,
      otherRoot,
      reparentedOut,
      pinnedOut,
    ],
    maxDepth: 3,
  });

  const parentNode = forest.nodeByKey.get(parent.key)!;
  const plan = planArchiveWithDescendants(parentNode, (n) => n.workspace.urgency === "running");

  // Strictly archives non-running nodes inside P's sidebar subtree (bottom-up); NEVER touches detached/reparented/pinned.
  assert.deepEqual(
    plan.toArchive.map((n) => n.workspace.id),
    ["a", "b1", "c", "p"],
  );
  // Running nodes are kept.
  assert.deepEqual(
    plan.skippedRunning.map((n) => n.workspace.id),
    ["a1", "b"],
  );
  // Both surviving running descendants had their parent archived -> both promoted to root (newParent = null).
  assert.deepEqual(
    plan.promotions.map((entry) => ({
      child: entry.child.workspace.id,
      newParent: entry.newParent?.workspace.id ?? null,
    })),
    [
      { child: "a1", newParent: null },
      { child: "b", newParent: null },
    ],
  );

  // Case 2: Running parent with idle intermediate child and running grandchild -> grandchild re-parents under running parent!
  const runningParent = ws("rp", { urgency: "running" });
  const idleMid = ws("mid", { nativeParentWorkspaceId: "rp" });
  const runningGrand = ws("rg", { nativeParentWorkspaceId: "mid", urgency: "running" });
  const idleLeaf = ws("leaf", { nativeParentWorkspaceId: "rp" });

  const forest2 = buildProjectForest({
    activeProjectKey: "proj_a",
    allWorkspaces: [runningParent, idleMid, runningGrand, idleLeaf],
    maxDepth: 3,
  });

  const plan2 = planArchiveWithDescendants(
    forest2.nodeByKey.get(runningParent.key)!,
    (n) => n.workspace.urgency === "running",
  );
  assert.deepEqual(
    plan2.toArchive.map((n) => n.workspace.id),
    ["mid", "leaf"],
  );
  assert.deepEqual(
    plan2.skippedRunning.map((n) => n.workspace.id),
    ["rg", "rp"],
  );
  assert.deepEqual(
    plan2.promotions.map((entry) => ({
      child: entry.child.workspace.id,
      newParent: entry.newParent?.workspace.id ?? null,
    })),
    [{ child: "rg", newParent: "rp" }],
  );

  // Case 3: Everything running -> nothing archived, no promotions.
  const allRunningPlan = planArchiveWithDescendants(
    forest2.nodeByKey.get(runningParent.key)!,
    () => true,
  );
  assert.deepEqual(allRunningPlan.toArchive, []);
  assert.equal(allRunningPlan.skippedRunning.length, 4);
  assert.deepEqual(allRunningPlan.promotions, []);
});

test("cross-host agent parents survive host changes without matching unrelated local IDs", () => {
  const windows = ws("root", { hostId: "windows" });
  const panel = ws("panel", { hostId: "linux", remoteParentKey: windows.key });
  const ios = ws("panel", { hostId: "mac", remoteParentKey: panel.key });
  const forest = (allWorkspaces: ForestWorkspaceInput[]) => buildProjectForest({ activeProjectKey: "proj_a", allWorkspaces });
  const online = forest([ios, panel, windows]);
  assert.deepEqual(getAncestorKeys(online, ios.key), [windows.key, panel.key]);
  assert.equal(online.nodeByKey.get(ios.key)?.crossHost, true);
  assert.equal(online.nodeByKey.get(windows.key)?.descendantCount, 2);
  assert.equal(canReparentWorkspace(online, windows.key, ios.key), false);
  const offline = forest([ios, panel]);
  assert.deepEqual(offline.roots.map(n => n.workspace.key), [panel.key]);
  assert.equal(offline.nodeByKey.get(panel.key)?.crossHost, false);
  assert.equal(offline.nodeByKey.get(ios.key)?.parentKey, panel.key);
});

test("explicit remote links, local overrides, detach and reset respect host boundaries", () => {
  const local = ws("target"), remote = ws("target", { hostId: "linux" });
  const child = ws("child", { remoteParentKey: remote.key });
  function parent(metadata: Record<string, unknown>, online = true) {
    return buildProjectForest({
      activeProjectKey: "proj_a",
      allWorkspaces: [local, ...(online ? [remote] : []), { ...child, metadata }],
    }).nodeByKey.get(child.key)?.parentKey;
  }
  const link = buildParentWorkspacePatch(remote.id, remote.hostId);
  assert.equal(parent(link), remote.key);
  assert.equal(parent(link, false), null);
  assert.equal(parent({ ...link, ...buildParentWorkspacePatch(local.id) }), local.key);
  assert.equal(parent({ ...link, ...buildDetachParentPatch() }), null);
  assert.equal(parent(buildResetParentPatch()), remote.key);
});

test("infer a cross-host workspace only when all local roots share a visible parent workspace", () => {
  const roots = [{ key: "mac/a", hostId: "mac" }, { key: "mac/b", hostId: "mac" }];
  const parents = new Map([["mac/a", "linux/x"], ["mac/b", "linux/y"]]);
  const workspace = { key: "linux/panel", hostId: "linux" };
  const locations = new Map([["linux/x", workspace], ["linux/y", workspace]]);
  assert.equal(remoteWorkspaceParent(roots, parents, locations), workspace.key);
  locations.set("linux/y", { ...workspace, key: "linux/other" });
  assert.equal(remoteWorkspaceParent(roots, parents, locations), null);
  locations.delete("linux/y");
  assert.equal(remoteWorkspaceParent(roots, parents, locations), null);
  parents.delete("mac/b");
  assert.equal(remoteWorkspaceParent(roots, parents, locations), null);
});
