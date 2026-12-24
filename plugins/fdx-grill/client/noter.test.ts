import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { sendWithNotes } from "./noter";

const scope = globalThis as { __fdxNoterBridge_v1?: unknown };
afterEach(() => {
  delete scope.__fdxNoterBridge_v1;
});

test("sends plain answers when Noter is absent, empty or broken", async () => {
  const calls: unknown[][] = [];
  const agent = { send: async (...args: unknown[]) => void calls.push(args) };
  await sendWithNotes(agent, "a", "Q1 - A");
  scope.__fdxNoterBridge_v1 = { take: () => null };
  await sendWithNotes(agent, "a", "Q1 - A");
  scope.__fdxNoterBridge_v1 = { take: () => { throw new Error("broken"); } };
  await sendWithNotes(agent, "a", "Q1 - A");
  assert.deepEqual(calls, [["Q1 - A"], ["Q1 - A"], ["Q1 - A"]]);
});

test("takes the notes along and gives them back when the send fails", async () => {
  const attachments = [{ type: "text", mimeType: "text/plain", text: "[Note 1]" }];
  const calls: unknown[][] = [];
  let pinned = "";
  let restored = 0;
  scope.__fdxNoterBridge_v1 = {
    take(_agentId: string, messageId: string) {
      pinned = messageId;
      return { attachments, restore: () => restored++ };
    },
  };
  await sendWithNotes({ send: async (...args) => void calls.push(args) }, "a", "Q1 - A");
  assert.deepEqual(calls, [["Q1 - A", { messageId: pinned, attachments }]]);
  assert.equal(restored, 0);
  await assert.rejects(sendWithNotes({ send: async () => { throw new Error("offline"); } }, "a", "Q1 - A"), /offline/);
  assert.equal(restored, 1);
});
