import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { contextDescription, contextPointer, planContextUpdate } from "./server/context-tool";
import { domainList, effectiveParent, inheritedDomainPatch, isWithin, summarizeDomains, type WorkspaceEntry } from "./server/context";
import { wrapUpWorkspacePatch } from "./server/wrap-up-tool";
import { DEFAULT_FDX_STAGES } from "./shared/fdx-contract";
import { DEFAULT_LIFECYCLE_SETTINGS, lifecycleSettings } from "./shared/settings";

const AT = "2026-12-02T15:00:00.000Z";
const stages = DEFAULT_FDX_STAGES.map(({ id, label }) => ({ id, label }));
const open = { declaredDomains: [], stages };

function ws(id: string, metadata: Record<string, unknown> = {}, parentWorkspaceId?: string): WorkspaceEntry {
  return {
    id,
    projectId: "p",
    projectRootPath: "/repo",
    workspaceDirectory: `/repo/${id}`,
    name: id,
    parentWorkspaceId,
    metadata,
  };
}

test("the vendored contract matches fdx-sidebar's when both are in the checkout", (t) => {
  const sidebar = path.join(import.meta.dirname, "../fdx-sidebar/shared/metadata-keys.ts");
  if (!existsSync(sidebar)) return t.skip("fdx-sidebar is not in this checkout");
  const vendored = readFileSync(path.join(import.meta.dirname, "shared/fdx-contract.ts"), "utf8");
  assert.equal(vendored, readFileSync(sidebar, "utf8"), "copy plugins/fdx-sidebar/shared/metadata-keys.ts over shared/fdx-contract.ts");
});

test("agent sets domain and stage on an empty workspace", () => {
  const plan = planContextUpdate({ domain: "Billing", stage: "implementation", stageDetail: "API first" }, ws("a"), open, AT);
  assert.equal(plan.error, undefined);
  assert.deepEqual(plan.patch, {
    "fdx.domain": "billing",
    "fdx.domainSource": "agent",
    "fdx.domainSetAt": AT,
    "fdx.stage": "implementation",
    "fdx.stageSource": "agent",
    "fdx.stageSetAt": AT,
    "fdx.stageDetail": "API first",
  });
});

test("user and workflow choices win over the agent", () => {
  const target = ws("a", {
    "fdx.domain": "sandbox",
    "fdx.domainSource": "user",
    "fdx.stage": "review",
    "fdx.stageSource": "workflow",
  });
  const plan = planContextUpdate({ domain: "billing", stage: "ci" }, target, open, AT);
  assert.deepEqual(plan.patch, {});
  assert.match(plan.lines.join("\n"), /Domain stays "sandbox": the user set it/);
  assert.match(plan.lines.join("\n"), /Stage stays "review": the workflow set it/);
});

test("agent overwrites auto and its own earlier values", () => {
  const target = ws("a", { "fdx.domain": "misc", "fdx.domainSource": "auto", "fdx.stage": "ideation", "fdx.stageSource": "agent" });
  const plan = planContextUpdate({ domain: "billing", stage: "review" }, target, open, AT);
  assert.equal(plan.patch["fdx.domain"], "billing");
  assert.equal(plan.patch["fdx.stage"], "review");
});

test("invalid domain, undeclared domain and unknown stage are refused", () => {
  assert.match(planContextUpdate({ domain: "Billing Team" }, ws("a"), open).error ?? "", /not a valid domain id/);
  const declared = { declaredDomains: [{ id: "billing", label: "Billing" }], stages };
  assert.match(planContextUpdate({ domain: "sandbox" }, ws("a"), declared).error ?? "", /not one of this project's domains[\s\S]*billing/);
  assert.equal(planContextUpdate({ domain: "billing" }, ws("a"), declared).error, undefined);
  assert.match(planContextUpdate({ stage: "shipping" }, ws("a"), open).error ?? "", /not a stage here/);
  assert.match(planContextUpdate({ stageDetail: "x" }, ws("a"), open).error ?? "", /needs a stage/);
});

test("stageDetail alone updates the detail of the current stage", () => {
  const plan = planContextUpdate({ stageDetail: "CI 3/4 and a long tail that gets cut" }, ws("a", { "fdx.stage": "ci", "fdx.stageSource": "agent" }), open, AT);
  assert.equal(plan.patch["fdx.stage"], "ci");
  assert.equal(plan.patch["fdx.stageDetail"], "CI 3/4 and a long tail t");
});

test("domain null clears; same domain is a no-op", () => {
  const target = ws("a", { "fdx.domain": "billing", "fdx.domainSource": "agent" });
  assert.equal(planContextUpdate({ domain: null }, target, open, AT).patch["fdx.domain"], null);
  assert.deepEqual(planContextUpdate({ domain: "billing" }, target, open, AT).patch, {});
});

test("tree checks follow fdx parent overrides", () => {
  const all = [
    ws("root"),
    ws("child", {}, "root"),
    ws("grandchild", {}, "child"),
    ws("moved", { "fdx.parentWorkspaceId": "root" }, "other"),
    ws("detached", { "fdx.detached": true }, "root"),
    ws("other"),
  ];
  assert.equal(isWithin("grandchild", "root", all), true);
  assert.equal(isWithin("moved", "root", all), true);
  assert.equal(isWithin("moved", "other", all), false);
  assert.equal(isWithin("detached", "root", all), false);
  assert.equal(isWithin("root", "child", all), false);
  assert.equal(effectiveParent(all[3]), "root");
});

test("known domains: declared ones first, else the ones in use by frequency", () => {
  const all = [ws("a", { "fdx.domain": "sandbox" }), ws("b", { "fdx.domain": "billing" }), ws("c", { "fdx.domain": "billing" }), ws("d")];
  assert.deepEqual(summarizeDomains(all), ["billing", "sandbox"]);
  assert.equal(domainList({ declaredDomains: [], usedDomains: [] }), "none yet");
  assert.equal(
    domainList({ declaredDomains: [{ id: "billing", label: "Billing", description: "Invoices" }], usedDomains: ["x"] }),
    "billing (Invoices)",
  );
});

test("wrap-up moves the workspace to post unless a user set the stage or there is no post stage", () => {
  assert.deepEqual(wrapUpWorkspacePatch({}, AT), {
    "fdx.stage": "post",
    "fdx.stageSource": "agent",
    "fdx.stageSetAt": AT,
    "fdx.stageDetail": null,
  });
  assert.deepEqual(wrapUpWorkspacePatch({ "fdx.stage": "review", "fdx.stageSource": "user" }, AT), {});
  assert.deepEqual(wrapUpWorkspacePatch({}, AT, ["todo", "done"]), {});
});

test("a child workspace inherits its parent's domain as derived, so anyone can move it", () => {
  const parent = ws("p", { "fdx.domain": "billing", "fdx.domainSource": "user" });
  assert.deepEqual(inheritedDomainPatch(ws("c", {}, "p"), parent, AT), {
    "fdx.domain": "billing",
    "fdx.domainSource": "derived",
    "fdx.domainSetAt": AT,
  });
  assert.equal(inheritedDomainPatch(ws("c", { "fdx.domain": "sandbox" }, "p"), parent, AT), null);
  assert.equal(inheritedDomainPatch(ws("c", {}, "p"), ws("p"), AT), null);
  assert.equal(inheritedDomainPatch(ws("c"), null, AT), null);
  const derived = planContextUpdate({ domain: "e2e-ci" }, ws("c", { "fdx.domain": "billing", "fdx.domainSource": "derived" }), open, AT);
  assert.equal(derived.patch["fdx.domain"], "e2e-ci");
});

test("stage tracking defaults to off and leaves domain tagging intact when disabled", () => {
  assert.equal(DEFAULT_LIFECYCLE_SETTINGS.trackStage, false);
  assert.equal(lifecycleSettings.schema.parse({}).trackStage, false);
  assert.doesNotMatch(contextPointer(false), /stage/i);
  assert.match(contextPointer(true), /domain and stage/);
  assert.doesNotMatch(contextDescription("billing", false), /stageDetail|ideation/);
  assert.match(contextDescription("billing", true), /ideation/);

  const plan = planContextUpdate(
    { domain: "billing", stage: "review", stageDetail: "PR #1" },
    ws("a"),
    open,
    AT,
    { trackStage: false },
  );
  assert.equal(plan.error, undefined);
  assert.deepEqual(plan.patch, {
    "fdx.domain": "billing",
    "fdx.domainSource": "agent",
    "fdx.domainSetAt": AT,
  });
  assert.match(plan.lines.join("\n"), /Stage tracking is disabled/);
});
