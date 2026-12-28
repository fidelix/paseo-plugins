import assert from "node:assert/strict";
import test from "node:test";
import { GRILL_ACTIVE_METADATA_KEY, GRILL_SUBMITTED_METADATA_KEY } from "../shared/contract";
import { announceRound, cancelReminders } from "./reminder";

const at = "2026-12-28T00:00:00Z";
const round = { roundId: "r1", questionCount: 2 };
const active = { [GRILL_ACTIVE_METADATA_KEY]: { roundId: "r1", questionCount: 2, at } };
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function setup(agent: Record<string, unknown>) {
  const sent: any[] = [];
  return {
    sent,
    paseo: { agents: { ref: () => ({ refresh: async () => ({ agent: { status: "idle", metadata: active, ...agent } }) }) } } as any,
    notifications: { send: async (input: any) => (sent.push(input), { status: "sent", notificationId: "n" }) } as any,
  };
}

test("a sub-agent's round is announced at once, since Paseo announces nothing", async () => {
  const { sent, paseo, notifications } = setup({});
  announceRound({ id: "a", title: "Cache plan", parentAgentId: "p" }, round, paseo, notifications, 60_000);
  await wait(1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body, "2 questions are waiting for you.");
  assert.deepEqual(sent[0].open, { type: "agent", agentId: "a" });
});

test("a main agent's round gets one later reminder, only while it still waits", async () => {
  const cases: [Record<string, unknown>, number][] = [
    [{}, 1],
    [{ status: "running" }, 0],
    [{ archivedAt: at }, 0],
    [{ metadata: {} }, 0],
    [{ metadata: { ...active, [GRILL_SUBMITTED_METADATA_KEY]: { r1: { status: "submitted", at } } } }, 0],
  ];
  for (const [agent, expected] of cases) {
    const { sent, paseo, notifications } = setup(agent);
    announceRound({ id: "a", title: null, parentAgentId: null }, round, paseo, notifications, 5);
    assert.equal(sent.length, 0);
    await wait(25);
    assert.equal(sent.length, expected, JSON.stringify(agent));
  }
});

test("a newer round replaces the reminder, and unloading cancels it", async () => {
  const { sent, paseo, notifications } = setup({ metadata: { [GRILL_ACTIVE_METADATA_KEY]: { roundId: "r2", questionCount: 1, at } } });
  const agent = { id: "a", title: null, parentAgentId: null };
  announceRound(agent, round, paseo, notifications, 5);
  announceRound(agent, { roundId: "r2", questionCount: 1 }, paseo, notifications, 5);
  await wait(25);
  assert.deepEqual(sent.map((item) => item.body), ["1 question is waiting for you."]);
  announceRound(agent, { roundId: "r2", questionCount: 1 }, paseo, notifications, 5);
  cancelReminders();
  await wait(25);
  assert.equal(sent.length, 1);
});
