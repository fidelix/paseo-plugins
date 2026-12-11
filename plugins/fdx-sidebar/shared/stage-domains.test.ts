import assert from "node:assert/strict";
import { test } from "node:test";
import { domainIdFor, humanizeDomainId, projectDomains, resolveDomainId, visibleDomainSections } from "./domains";
import { EMPTY_FDX_METADATA } from "./metadata-keys";
import { deriveStageId, resolveStage } from "./stage";

const noPr = { pullRequest: null, hasDiff: false };
const pr = (over: Partial<{ state: string; isMerged: boolean; isDraft: boolean; reviewDecision: "pending" | "approved" | "changes_requested" | null }>) => ({
  pullRequest: { state: "open", isMerged: false, isDraft: false, reviewDecision: null, ...over },
  hasDiff: true,
});

test("derived stage follows the pull request", () => {
  assert.equal(deriveStageId(noPr), "ideation");
  assert.equal(deriveStageId({ pullRequest: null, hasDiff: true }), "implementation");
  assert.equal(deriveStageId(pr({ isDraft: true })), "implementation");
  assert.equal(deriveStageId(pr({})), "review");
  assert.equal(deriveStageId(pr({ reviewDecision: "changes_requested" })), "review");
  assert.equal(deriveStageId(pr({ reviewDecision: "approved" })), "ci");
  assert.equal(deriveStageId(pr({ state: "MERGED", isMerged: true })), "post");
  assert.equal(deriveStageId(pr({ state: "closed" })), "implementation");
});

test("a marked stage wins; an unknown one falls back to derived", () => {
  const marked = resolveStage({ ...EMPTY_FDX_METADATA, stage: "ci", stageDetail: "soak 9/15", stageSource: "agent" }, noPr);
  assert.equal(marked.stage.id, "ci");
  assert.equal(marked.index, 3);
  assert.equal(marked.detail, "soak 9/15");
  assert.equal(marked.source, "agent");
  const unknown = resolveStage({ ...EMPTY_FDX_METADATA, stage: "qa" }, pr({}));
  assert.equal(unknown.stage.id, "review");
  assert.equal(unknown.source, "derived");
});

test("domains: saved order first, then ids agents set", () => {
  const saved = [{ id: "sandbox", label: "Sandbox" }];
  assert.deepEqual(
    projectDomains(saved, ["incidents", "sandbox", "boxes", "incidents"]).map((domain) => domain.id),
    ["sandbox", "boxes", "incidents"],
  );
  assert.equal(humanizeDomainId("personal-boxes"), "Personal boxes");
  assert.equal(domainIdFor("Personal boxes", new Set(["personal-boxes"])), "personal-boxes-2");
  assert.equal(domainIdFor("Ação & CI", new Set()), "acao-ci");
});

test("domain of a workspace: metadata, then branch prefix, else unassigned", () => {
  const domains = [{ id: "boxes", label: "Boxes", branchPrefixes: ["asf-29"] }];
  assert.equal(resolveDomainId("sandbox", "asf-2979-home", domains), "sandbox");
  assert.equal(resolveDomainId(null, "ASF-2979-home", domains), "boxes");
  // An explicit user clear keeps the workspace Unassigned even when the branch matches a prefix.
  assert.equal(resolveDomainId(null, "ASF-2979-home", domains, "user"), null);
  assert.equal(resolveDomainId(null, "main", domains), null);
  assert.equal(resolveDomainId(null, null, domains), null);
});

test("empty domain sections are hidden automatically while stale-only domains stay visible", () => {
  const sections = [
    { key: "unassigned", domain: null, roots: [], visible: [], hidden: 0 },
    { key: "empty-saved", domain: { id: "empty", label: "Empty" }, roots: [], visible: [], hidden: 0 },
    { key: "active", domain: { id: "active", label: "Active" }, roots: ["w1"], visible: ["w1"], hidden: 0 },
    { key: "stale-only", domain: { id: "stale", label: "Stale" }, roots: ["w2"], visible: [], hidden: 1 },
  ];
  assert.deepEqual(
    visibleDomainSections(sections).map((section) => section.key),
    ["active", "stale-only"],
  );
  const withUnassigned = [{ ...sections[0], roots: ["w0"], visible: ["w0"] }, ...sections.slice(1)];
  assert.deepEqual(
    visibleDomainSections(withUnassigned).map((section) => section.key),
    ["unassigned", "active", "stale-only"],
  );
});
