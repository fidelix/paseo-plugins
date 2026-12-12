// Zero-spend unit tests for server/retention.ts config resolution and prune
// planning. Run: node --test server/retention.test.ts
// Pure logic only; the SDK-backed executor is exercised manually against a
// copied real store (see README "Local state").
import { describe, it } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error: `.ts` specifier required so node --test type-stripping resolves it (tsc Bundler mode maps extensionless/`.js`)
import { DEFAULT_RETENTION_CONFIG, planPrune, resolveRetentionConfig, type PrunableAgent } from "./retention.ts";

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;

function agent(
  agentId: string,
  ageDays: number,
  overrides: Partial<PrunableAgent> = {},
): PrunableAgent {
  return {
    agentId,
    status: "idle",
    updatedAt: NOW - ageDays * DAY,
    blobBytes: 0,
    ...overrides,
  };
}

describe("resolveRetentionConfig", () => {
  it("falls back to the defaults", () => {
    assert.deepEqual(resolveRetentionConfig(undefined, {}), DEFAULT_RETENTION_CONFIG);
    assert.deepEqual(resolveRetentionConfig({}, {}), DEFAULT_RETENTION_CONFIG);
  });

  it("stored settings override the defaults", () => {
    assert.deepEqual(
      resolveRetentionConfig(
        { storeRetentionDays: 7, storeMaxMb: 512, persistRunEvents: true },
        {},
      ),
      { retentionDays: 7, maxStoreBytes: 512_000_000, persistRunEvents: true },
    );
  });

  it("env overrides stored settings", () => {
    assert.deepEqual(
      resolveRetentionConfig(
        { storeRetentionDays: 7, storeMaxMb: 512, persistRunEvents: true },
        {
          CURSOR_SDK_STORE_RETENTION_DAYS: "3",
          CURSOR_SDK_STORE_MAX_MB: "128",
          CURSOR_SDK_PERSIST_RUN_EVENTS: "0",
        },
      ),
      { retentionDays: 3, maxStoreBytes: 128_000_000, persistRunEvents: false },
    );
  });

  it("0 disables the age prune and the size cap", () => {
    assert.deepEqual(
      resolveRetentionConfig(
        { storeRetentionDays: 0, storeMaxMb: 0 },
        { CURSOR_SDK_PERSIST_RUN_EVENTS: "1" },
      ),
      { retentionDays: 0, maxStoreBytes: 0, persistRunEvents: true },
    );
  });

  it("invalid env and stored values are ignored", () => {
    assert.deepEqual(
      resolveRetentionConfig(
        { storeRetentionDays: -1, storeMaxMb: 1.5, persistRunEvents: true },
        {
          CURSOR_SDK_STORE_RETENTION_DAYS: "abc",
          CURSOR_SDK_STORE_MAX_MB: "-9",
          CURSOR_SDK_PERSIST_RUN_EVENTS: "maybe",
        },
      ),
      { retentionDays: 30, maxStoreBytes: 4096_000_000, persistRunEvents: true },
    );
  });
});

describe("planPrune", () => {
  const base = { now: NOW, retentionDays: 30, maxStoreBytes: 0, indexBytes: 0 };

  it("prunes agents past the age cutoff, oldest first", () => {
    const agents = [agent("new", 1), agent("old-b", 40), agent("old-a", 90), agent("edge", 30)];
    assert.deepEqual(planPrune(agents, base), ["old-a", "old-b"]);
  });

  it("never prunes protected or running agents, whatever their age", () => {
    const agents = [
      agent("live", 90),
      agent("running", 90, { status: "running" }),
      agent("gone", 90),
    ];
    assert.deepEqual(
      planPrune(agents, { ...base, protectedAgentIds: new Set(["live"]) }),
      ["gone"],
    );
  });

  it("retentionDays 0 disables the age prune", () => {
    assert.deepEqual(
      planPrune([agent("ancient", 900)], { ...base, retentionDays: 0 }),
      [],
    );
  });

  it("size cap deletes oldest eligible agents until the store fits", () => {
    const agents = [
      agent("a", 2, { blobBytes: 100 }),
      agent("b", 5, { blobBytes: 100 }),
      agent("c", 9, { blobBytes: 100 }),
      agent("d", 20, { blobBytes: 100 }),
    ];
    // index 100 + blobs 400 = 500; cap 250 needs three oldest gone (-> 200).
    assert.deepEqual(
      planPrune(agents, { ...base, retentionDays: 0, maxStoreBytes: 250, indexBytes: 100 }),
      ["d", "c", "b"],
    );
  });

  it("size cap counts the index and stops when nothing eligible remains", () => {
    const agents = [
      agent("live", 50, { blobBytes: 900 }),
      agent("gone", 50, { blobBytes: 100 }),
    ];
    // index alone (500) already exceeds the cap; the protected agent stays.
    assert.deepEqual(
      planPrune(agents, {
        ...base,
        retentionDays: 0,
        maxStoreBytes: 250,
        indexBytes: 500,
        protectedAgentIds: new Set(["live"]),
      }),
      ["gone"],
    );
  });

  it("age and size prunes union, ordered oldest first", () => {
    const agents = [
      agent("recent-big", 1, { blobBytes: 1_000 }),
      agent("old-small", 60, { blobBytes: 1 }),
    ];
    assert.deepEqual(
      planPrune(agents, { ...base, maxStoreBytes: 500, indexBytes: 0 }),
      ["old-small", "recent-big"],
    );
  });

  it("an empty store plans nothing", () => {
    assert.deepEqual(planPrune([], base), []);
  });
});
