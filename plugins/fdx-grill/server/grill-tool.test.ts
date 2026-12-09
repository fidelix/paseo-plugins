import assert from "node:assert/strict";
import test from "node:test";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import contributeServer from "../index.server";
import {
  GRILL_ACTIVE_METADATA_KEY,
  GRILL_CARD_KIND,
  GRILL_CARD_VERSION,
  GRILL_SUBMITTED_METADATA_KEY,
  GRILL_TOOL,
  buildGrillCardFromTool,
  findGrillReceipt,
  grillCardSchema,
  isGrillToolName,
  readActiveGrill,
  readSubmittedRound,
} from "../shared/contract";
import { GRILL_SYSTEM_PROMPT, grillRoundTool } from "./grill-tool";
import { handleTurnBefore } from "./hooks";

test("server contribute registers agent.open.before with grill_round tool and grilling-only prompt", async () => {
  const hooks = new Map<string, (...args: any[]) => Promise<any>>();
  const mockServer = {
    handle: () => () => {},
    addHook: (name: string, fn: (...args: any[]) => Promise<any>) => {
      hooks.set(name, fn);
      return () => hooks.delete(name);
    },
  } as unknown as PluginServerContext;

  const cleanup = contributeServer(mockServer);
  assert.ok(hooks.has("agent.open.before"));
  assert.ok(hooks.has("agent.turn.before"));

  const onOpen = hooks.get("agent.open.before")!;

  // Background and history sessions must NOT receive the tool or prompt
  assert.equal(
    await onOpen({ request: { background: true, provider: "claude", tools: [], appendSystemPrompt: [] } }, {}),
    undefined,
  );
  assert.equal(
    await onOpen({ request: { background: false, purpose: "history", provider: "claude", tools: [], appendSystemPrompt: [] } }, {}),
    undefined,
  );

  // Interactive agents (any provider) receive grill_round + focused grilling-only instruction
  for (const provider of ["claude", "codex", "cursor-sdk", "opencode"]) {
    const next = await onOpen(
      { request: { background: false, provider, tools: [], appendSystemPrompt: ["existing"] } },
      {},
    );
    assert.ok(next);
    assert.equal(next.tools.length, 1);
    assert.equal(next.tools[0].name, GRILL_TOOL);
    assert.deepEqual(next.appendSystemPrompt, ["existing", GRILL_SYSTEM_PROMPT]);
  }

  await cleanup();
});

test("full tool -> receipt -> card -> turn.before supersede flow works end-to-end", async () => {
  let metadata: Record<string, unknown> = {};
  const mockPaseo = {
    agents: {
      ref: () => ({
        setMetadata: async (patch: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(patch)) {
            if (v === null) delete metadata[k];
            else metadata[k] = v;
          }
        },
      }),
    },
  };

  const input = {
    roundLabel: "Grill · Auth & Sessions",
    intro: "Checked `auth.ts`.",
    questions: [
      {
        id: "Q1",
        title: "Session TTL",
        body: "Today sessions end when the tab closes.",
        options: [
          { key: "A", label: "30 days idle" },
          { key: "B", label: "7 days fixed" },
        ],
        recommendedOption: "A",
        recommendation: "Matches refresh token TTL.",
      },
    ],
    outro: "",
  };

  const result = await grillRoundTool.execute(input, {
    agent: { id: "agent-1", cwd: "/tmp", metadata } as any,
    paseo: mockPaseo as any,
    signal: new AbortController().signal,
  });

  assert.equal(result.isError, undefined);
  assert.match(result.text ?? "", /do not repeat the questions/i);

  const receipt = findGrillReceipt(result.text);
  assert.ok(receipt);

  // Active metadata was written
  const active = readActiveGrill(metadata);
  assert.ok(active);
  assert.equal(active.roundId, receipt.roundId);
  assert.equal(active.questionCount, 1);

  // Client card builder produces a valid grillCardSchema payload from tool call + receipt
  assert.equal(isGrillToolName("mcp__paseo__grill_round"), true);
  const card = buildGrillCardFromTool(input, receipt);
  assert.ok(card);
  const validated = grillCardSchema.parse(card);
  assert.equal(validated.roundId, receipt.roundId);
  assert.equal(GRILL_CARD_KIND, "grill-round");
  assert.equal(GRILL_CARD_VERSION, 1);
  assert.equal(validated.questions[0].recommendedOption, "A");

  // Sending a new user turn retires active round as superseded
  await handleTurnBefore(
    { agent: { id: "agent-1", background: false, metadata } } as any,
    { paseo: mockPaseo } as any,
  );
  assert.equal(metadata[GRILL_ACTIVE_METADATA_KEY], undefined);
  const retired = readSubmittedRound(metadata, receipt.roundId);
  assert.ok(retired);
  assert.equal(retired.status, "superseded");
  assert.ok(metadata[GRILL_SUBMITTED_METADATA_KEY]);
});
