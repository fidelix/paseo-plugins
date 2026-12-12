import { setImmediate } from "node:timers/promises";
import { loadCursorSdk } from "./cursor-sdk-loader.js";
import type { CursorLocalAgentStore } from "./cursor-sdk-loader.js";

// Cursor SDK 1.5.2 applies the public messages.list limit after decoding the
// entire checkpoint. Page the blob references instead, and let the SDK decode
// the messages and tools in each page. The on-disk checkpoint is never changed.
const ROOT_TURN_FIELD = 8; // ConversationStateStructure.turns
const AGENT_TURN_FIELD = 1; // ConversationTurnStructure.agent_conversation_turn
const USER_FIELD = 1; // AgentConversationTurnStructure.user_message
const STEP_FIELD = 2; // AgentConversationTurnStructure.steps
const STEPS_PER_PAGE = 16;

export async function* readCursorHistory(
  store: CursorLocalAgentStore,
  agentId: string,
  cwd: string,
) {
  const agent = await store.agents.get({ agentId });
  const rootId = agent?.latestCheckpoint?.rootBlobId ?? agent?.latestCheckpoint?.blobId;
  const checkpoints = store.checkpoints;
  if (!agent || agent.cwd !== cwd || !rootId || !checkpoints) return;

  const root = await checkpoints.get({ agentId, blobId: rootId });
  if (!root) throw new Error("Missing Cursor conversation checkpoint");
  const snapshot = {
    ...agent,
    latestCheckpoint: { ...agent.latestCheckpoint, rootBlobId: rootId },
  };
  const { Agent } = loadCursorSdk();

  for (const turnRef of lengthFields(root, ROOT_TURN_FIELD)) {
    const turnId = Buffer.from(turnRef.value).toString("hex");
    const turn = await checkpoints.get({ agentId, blobId: turnId });
    if (!turn) continue;
    // Shell-only turns don't have a user message or model steps to replay.
    const agentTurn = lengthFields(turn, AGENT_TURN_FIELD).next().value?.value;
    if (!agentTurn) continue;
    const user = lengthFields(agentTurn, USER_FIELD).next().value?.encoded;
    if (!user) continue;
    const steps = lengthFields(agentTurn, STEP_FIELD);
    let next = steps.next();
    let first = true;
    do {
      const fields = [user];
      for (let i = 0; i < STEPS_PER_PAGE && !next.done; i++) {
        fields.push(next.value.encoded);
        next = steps.next();
      }
      const page = agentTurnBlob(fields);
      // Give messages.list a read-only view of a single page of one turn. Keep
      // the same snapshot even if the real agent's checkpoint advances.
      const pageStore: CursorLocalAgentStore = {
        agents: {
          async update() {
            throw new Error("Cursor history snapshot is read-only");
          },
          async delete() {
            throw new Error("Cursor history snapshot is read-only");
          },
          async list(input) {
            if (input?.filter?.cwd && input.filter.cwd !== cwd) {
              return { items: [] };
            }
            return { items: [snapshot] };
          },
          async get(input) {
            return input.agentId === agentId ? snapshot : null;
          },
        },
        runs: store.runs,
        checkpoints: {
          async get(input) {
            if (input.agentId !== agentId) return null;
            if (input.blobId === rootId) return turnRef.encoded;
            if (input.blobId === turnId) return page;
            return checkpoints.get(input);
          },
        },
      };
      const messages = await Agent.messages.list(agentId, {
        runtime: "local",
        cwd,
        store: pageStore,
      });
      for (const { message } of messages) {
        yield { message, includeUser: first };
      }
      first = false;
      // Let the worker drain emitted timeline frames before decoding more blobs.
      await setImmediate();
    } while (!next.done);
  }
}

function agentTurnBlob(fields: readonly Uint8Array[]): Uint8Array {
  let size = fields.reduce((sum, field) => sum + field.byteLength, 0);
  const header = [(AGENT_TURN_FIELD << 3) | 2];
  while (size >= 128) {
    header.push((size % 128) | 128);
    size = Math.floor(size / 128);
  }
  header.push(size);
  return Buffer.concat([Buffer.from(header), ...fields]);
}

// Keep length-delimited field bytes intact and skip scalars without decoding
// them. Only the reference tables depend on the checkpoint wire format.
function* lengthFields(bytes: Uint8Array, field: number): Generator<{
  encoded: Uint8Array;
  value: Uint8Array;
}, void> {
  let offset = 0;
  function readVarint(maxBytes: number): number {
    let value = 0;
    for (let i = 0; i < maxBytes && offset < bytes.length; i++) {
      const byte = bytes[offset++]!;
      value += (byte & 127) * 2 ** (7 * i);
      if (byte < 128) return value;
    }
    throw new Error("Invalid Cursor checkpoint field");
  }
  while (offset < bytes.length) {
    const start = offset;
    const key = readVarint(5);
    if (key < 8 || key > 0xffffffff) throw new Error("Invalid Cursor checkpoint field tag");
    switch (key % 8) {
      case 0:
        readVarint(10);
        break;
      case 1:
        offset += 8;
        break;
      case 2: {
        const size = readVarint(5);
        const valueStart = offset;
        offset += size;
        if (offset > bytes.length) throw new Error("Truncated Cursor checkpoint field");
        if (Math.floor(key / 8) === field) {
          yield { encoded: bytes.subarray(start, offset), value: bytes.subarray(valueStart, offset) };
        }
        break;
      }
      case 5:
        offset += 4;
        break;
      default:
        throw new Error("Unsupported Cursor checkpoint field type");
    }
    if (offset > bytes.length) throw new Error("Truncated Cursor checkpoint field");
  }
}
