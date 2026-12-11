import assert from "node:assert/strict";
import test from "node:test";
import { encodeGrillReceipt } from "../shared/contract";
import { transformGrillToolCall } from "./transform";

test("transformGrillToolCall skips timeline-delivered receipts to prevent duplicate cards", () => {
  const input = {
    roundLabel: "Grill · Auth & Sessions",
    questions: [{ id: "Q1", title: "Session TTL", recommendation: "30 days idle." }],
  };
  const receipt = { roundId: "r-timeline-1", at: "2026-12-10T23:52:04.004Z", delivery: "timeline" as const };
  const result = transformGrillToolCall({
    item: {
      type: "tool_call",
      callId: "call-1",
      name: "mcp__paseo__grill_round",
      status: "completed",
      error: null,
      detail: {
        type: "unknown",
        input,
        output: `Grill round card queued.\n\n${encodeGrillReceipt(receipt)}`,
      },
    } as any,
    phase: "complete",
  });
  assert.equal(result, undefined);
});

test("transformGrillToolCall still renders legacy receipts without delivery field", () => {
  const input = {
    roundLabel: "Grill · Legacy Round",
    questions: [{ id: "Q1", title: "Keep legacy?", recommendation: "Yes." }],
  };
  const receipt = { roundId: "legacy-1", at: "2026-12-09T18:00:00.000Z" };
  const result = transformGrillToolCall({
    item: {
      type: "tool_call",
      callId: "legacy-call",
      name: "mcp__paseo__grill_round",
      status: "completed",
      error: null,
      detail: {
        type: "unknown",
        input,
        output: `Grill round card shown.\n\n${encodeGrillReceipt(receipt)}`,
      },
    } as any,
    phase: "complete",
  });
  assert.ok(result);
  assert.equal(result.items.length, 1);
  assert.equal((result.items[0].data as { roundId: string }).roundId, "legacy-1");
});
