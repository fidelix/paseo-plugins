import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { CursorLocalAgentStore } from "./cursor-sdk-loader.js";
// @ts-expect-error: node --test resolves the TypeScript source directly.
import { readCursorHistory } from "./history.ts";

const cwd = "/workspace";
const agentId = "agent-history-test";

function field(number: number, data: string | Uint8Array): Buffer {
  const bytes = Buffer.from(data);
  let length = bytes.length;
  const prefix = [(number << 3) | 2];
  while (length > 127) {
    prefix.push((length & 127) | 128);
    length >>>= 7;
  }
  return Buffer.concat([Buffer.from([...prefix, length]), bytes]);
}

function fixture() {
  const blobs = new Map<string, Uint8Array>();
  const reads: string[] = [];
  function save(bytes: Uint8Array): Buffer {
    const id = createHash("sha256").update(bytes).digest();
    blobs.set(id.toString("hex"), bytes);
    return id;
  }
  const firstSteps = Array.from({ length: 45 }, (_, i) => `reply-${i + 1}`);
  function turn(prompt: string, replies: string[]): Buffer {
    const user = field(1, save(field(1, prompt)));
    const steps = replies.map((reply) => field(2, save(field(1, field(1, reply)))));
    return save(field(1, Buffer.concat([user, ...steps])));
  }
  const firstTurn = turn("first prompt", firstSteps);
  const lastTurn = turn("last prompt", []);
  const root = save(Buffer.concat([
    field(1, "not a turn reference"),
    field(8, firstTurn),
    Buffer.from([0x88, 0x01, 0xa0, 0x8d, 0x06]), // unrelated varint field 17
    field(8, lastTurn),
  ]));
  const store: CursorLocalAgentStore = {
    agents: {
      get: async () => ({
        agentId, cwd, status: "idle", createdAt: 1, updatedAt: 1,
        latestCheckpoint: { rootBlobId: root.toString("hex") },
      }),
      update: async () => assert.fail("replay must not write to the store"),
      delete: async () => assert.fail("replay must not write to the store"),
      list: async () => assert.fail("replay should not list agents"),
    },
    runs: {
      get: async () => assert.fail("replay should not read runs"),
      update: async () => assert.fail("replay must not write to the store"),
    },
    checkpoints: {
      async get({ blobId }) {
        reads.push(blobId);
        return blobs.get(blobId) ?? null;
      },
    },
  };
  return { store, reads, firstSteps, lastTurn };
}

test("replays the full checkpoint in order using bounded pages and emits each prompt once", async () => {
  const { store, reads, firstSteps, lastTurn } = fixture();
  const prompts: string[] = [];
  const replies: string[] = [];
  let previousReads = 0;
  for await (const page of readCursorHistory(store, agentId, cwd)) {
    const decoded = page.message as {
      turn: { case: string; value: {
        userMessage: { text: string };
        steps: { message: { case: string; value: { text: string } } }[];
      } };
    };
    assert.equal(decoded.turn.case, "agentConversationTurn");
    const { userMessage, steps } = decoded.turn.value;
    if (replies.length === 0) assert.ok(!reads.includes(lastTurn.toString("hex")));
    assert.ok(reads.length - previousReads <= 20, "a page must not hydrate the full turn");
    previousReads = reads.length;
    if (page.includeUser) prompts.push(userMessage.text);
    replies.push(...steps.map((step) => step.message.value.text));
  }
  assert.deepEqual(prompts, ["first prompt", "last prompt"]);
  assert.deepEqual(replies, firstSteps);
});

test("does not read checkpoint blobs for another workspace", async () => {
  const { store, reads } = fixture();
  assert.deepEqual(await readCursorHistory(store, agentId, "/other").next(), { done: true, value: undefined });
  assert.deepEqual(reads, []);
});
