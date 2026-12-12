import assert from "node:assert/strict";
import test from "node:test";
import { archiveHoldReason, pendingGrillId, sidebarIndicator } from "./client/workspace-status";
import { resolveNeed } from "./shared/needs-you";

const at = "2026-12-12T12:24:47Z";
const active = { roundId: "round-1", questionCount: 3, at };
const agent = {
  status: "idle" as const,
  parentAgent: { id: "parent" },
  background: false,
  requiresAttention: false,
  metadata: { "fdxGrill.active": active },
};

test("an idle subagent's unanswered grill remains actionable after reading it", () => {
  const id = pendingGrillId(agent);
  assert.equal(id, active.roundId);
  const need = resolveNeed(id, null);
  assert.equal(need?.kind, "question");
  assert.equal(need?.print, "grill:round-1");
  const permission = { kind: "permission" as const, detail: null, print: "permission:1" };
  assert.equal(resolveNeed(id, permission), permission);
  const next = pendingGrillId({ ...agent, metadata: {
    "fdxGrill.active": { ...active, roundId: "round-2" },
    "fdxGrill.submitted": { "round-1": { status: "superseded", at } },
  } });
  assert.equal(next, "round-2");
  assert.notEqual(resolveNeed(next, null)?.print, need?.print);
});

test("submission, supersession and continuing the conversation clear the question", () => {
  for (const status of ["submitted", "superseded"]) {
    const id = pendingGrillId({ ...agent, metadata: {
      ...agent.metadata, "fdxGrill.submitted": { "round-1": { status, at } },
    } });
    assert.equal(resolveNeed(id, null), null);
  }
  assert.equal(pendingGrillId({ ...agent, metadata: {} }), null);
});

test("hidden helpers, unfinished turns and malformed active records do not prompt", () => {
  assert.equal(pendingGrillId({ ...agent, background: true }), null);
  for (const status of ["running", "initializing", "error", "closed"] as const) {
    assert.equal(pendingGrillId({ ...agent, status }), null);
  }
  assert.equal(pendingGrillId({ ...agent, metadata: { "fdxGrill.active": { roundId: "r" } } }), null);
  for (const value of [null, [], "yes", { roundId: "", at }]) {
    assert.equal(pendingGrillId({ ...agent, metadata: { "fdxGrill.active": value } }), null);
  }
});

test("only the matching workspace needs input and stays out of default bulk archive", () => {
  const ref = { kind: "workspace" as const, hostId: "mac", id: "w", key: "mac:w" };
  const workspace = { ref, indicator: "done" as const };
  const indicator = sidebarIndicator(new Set([ref.key]));
  assert.equal(indicator(workspace), "needs_input");
  assert.equal(archiveHoldReason(indicator(workspace)), "needsInput");
  assert.equal(indicator({ ...workspace, ref: { ...ref, hostId: "linux", key: "linux:w" } }), "done");
  assert.equal(sidebarIndicator(new Set())(workspace), "done");
});
