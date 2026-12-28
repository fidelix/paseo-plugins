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
  encodeGrillReceipt,
  findGrillReceipt,
  grillCardSchema,
  grillTimelineItemId,
  isGrillToolName,
  readActiveGrill,
  readSubmittedRound,
} from "../shared/contract";
import { GRILL_SYSTEM_PROMPT, grillRoundTool, resetPendingGrillStateForTests } from "./grill-tool";
import { handleTurnAfter, handleTurnBefore } from "./hooks";

test("server contribute registers agent.open.before, agent.turn.before, and agent.turn.after", async () => {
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
  assert.ok(hooks.has("agent.turn.after"));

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
  for (const provider of ["claude", "codex", "cursor-sdk", "opencode", "deepseek-harness-native"]) {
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

test("full tool -> turn.after timeline.append -> no tool_call duplicate -> turn.before supersede flow", async () => {
  resetPendingGrillStateForTests();
  let metadata: Record<string, unknown> = {};
  const appended: Array<Record<string, unknown>> = [];
  let entries: Array<{ turnId: string; item: Record<string, unknown> }> = [];
  const mockPaseo = {
    agents: {
      ref: () => ({
        refresh: async () => ({ agent: { metadata } }),
        setMetadata: async (patch: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(patch)) {
            if (v === null) delete metadata[k];
            else metadata[k] = v;
          }
        },
        timeline: {
          append: async (item: Record<string, unknown>) => {
            appended.push(item);
            return { seq: 100 + appended.length, epoch: "e1" };
          },
          refetch: async () => ({ entries }),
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
  } as any);

  assert.equal(result.isError, undefined);
  assert.match(result.text ?? "", /do not repeat the questions/i);

  const receipt = findGrillReceipt(result.text);
  assert.ok(receipt);
  assert.equal(receipt.delivery, "timeline");

  // Active metadata was written
  const active = readActiveGrill(metadata);
  assert.ok(active);
  assert.equal(active.roundId, receipt.roundId);
  assert.equal(active.questionCount, 1);
  assert.equal(isGrillToolName("mcp__paseo__grill_round"), true);

  // agent.turn.after appends the card AFTER the turn's final assistant_message so collapseTurns keeps it visible
  await handleTurnAfter(
    { agent: { id: "agent-1", background: false, metadata }, turnId: "turn:1", outcome: { kind: "completed" } } as any,
    { paseo: mockPaseo } as any,
  );
  assert.equal(appended.length, 1);
  assert.equal(appended[0].type, "plugin");
  assert.equal(appended[0].id, grillTimelineItemId(receipt.roundId));
  assert.equal(appended[0].kind, GRILL_CARD_KIND);
  assert.equal(appended[0].version, GRILL_CARD_VERSION);
  const validated = grillCardSchema.parse(appended[0].data);
  assert.equal(validated.roundId, receipt.roundId);
  assert.equal(validated.questions[0].recommendedOption, "A");

  // Calling handleTurnAfter again does NOT duplicate the card
  await handleTurnAfter(
    { agent: { id: "agent-1", background: false, metadata }, turnId: "turn:1", outcome: { kind: "completed" } } as any,
    { paseo: mockPaseo } as any,
  );
  assert.equal(appended.length, 1);

  const startTurn = (turnId: string) =>
    handleTurnBefore(
      { agent: { id: "agent-1", background: false, metadata }, turnId } as any,
      { paseo: mockPaseo } as any,
      [0, 1, 1],
    );

  // A turn Paseo or another agent started, or of unknown origin, leaves the round open
  for (const callId of ["paseo-change-request:x", "paseo-agent-message:x", "paseo-system:x"]) {
    entries = [{ turnId: "turn:2", item: { type: "tool_call", callId } }];
    await startTurn("turn:2");
    assert.equal(readActiveGrill(metadata)?.roundId, receipt.roundId);
  }
  entries = [{ turnId: "turn:2", item: { type: "user_message", text: "older turn" } }];
  await startTurn("turn:3");
  assert.equal(readActiveGrill(metadata)?.roundId, receipt.roundId);

  // Answers recorded while the hook waits are kept as submitted
  const before = metadata;
  const pending = startTurn("turn:3");
  metadata = {
    [GRILL_SUBMITTED_METADATA_KEY]: { [receipt.roundId]: { status: "submitted", at: "2026-12-24T21:20:00.000Z" } },
  };
  entries = [{ turnId: "turn:3", item: { type: "user_message", text: "Q1 - A" } }];
  await pending;
  assert.equal(readSubmittedRound(metadata, receipt.roundId)?.status, "submitted");
  metadata = before;

  // Sending a new user turn retires active round as superseded
  await startTurn("turn:3");
  assert.equal(metadata[GRILL_ACTIVE_METADATA_KEY], undefined);
  const retired = readSubmittedRound(metadata, receipt.roundId);
  assert.ok(retired);
  assert.equal(retired.status, "superseded");
  assert.ok(metadata[GRILL_SUBMITTED_METADATA_KEY]);
});

test("handleTurnAfter recovers active grill card from timeline if plugin reloaded mid-turn", async () => {
  resetPendingGrillStateForTests();
  const roundId = "a89129d3-3bb5-4226-a429-f10ee914b457";
  const at = "2026-12-10T23:52:04.004Z";
  const toolInput = {
    roundLabel: "Grill · Cadastro por link/QR · Rodada 1",
    intro: "Verified existing invite flow.",
    questions: [
      {
        id: "Q1",
        title: "Escopo do ENG-1312",
        options: [
          { key: "A", label: "Apenas cadastro por link/QR + aprovação" },
          { key: "B", label: "Manter tudo no ENG-1312" },
        ],
        recommendedOption: "A",
        recommendation: "A: fila de aprovação nasce aqui.",
      },
    ],
  };
  const toolOutput = `Grill round card queued (1 question).\n\n${encodeGrillReceipt({ roundId, at, delivery: "timeline" })}`;

  const appended: Array<Record<string, unknown>> = [];
  const mockPaseo = {
    agents: {
      ref: () => ({
        timeline: {
          refetch: async () => ({
            entries: [
              {
                turnId: "turn:1",
                item: {
                  type: "tool_call",
                  callId: "toolu_01Sf9cUYjRCFKv1GJSuPCSin",
                  name: "mcp__paseo__grill_round",
                  status: "completed",
                  error: null,
                  detail: { type: "unknown", input: toolInput, output: toolOutput },
                },
              },
              {
                turnId: "turn:1",
                item: { type: "assistant_message", text: "Respondo o resto no cartão." },
              },
            ],
          }),
          append: async (item: Record<string, unknown>) => {
            appended.push(item);
            return { seq: 89, epoch: "e1" };
          },
        },
      }),
    },
  };

  await handleTurnAfter(
    {
      agent: {
        id: "4c3e9cde-c916-4653-894e-a481ce435a86",
        background: false,
        metadata: { [GRILL_ACTIVE_METADATA_KEY]: { roundId, questionCount: 1, at } },
      },
      turnId: "turn:1",
      outcome: { kind: "completed" },
    } as any,
    { paseo: mockPaseo } as any,
  );

  assert.equal(appended.length, 1);
  assert.equal(appended[0].id, grillTimelineItemId(roundId));
  const validated = grillCardSchema.parse(appended[0].data);
  assert.equal(validated.roundId, roundId);
  assert.equal(validated.questions.length, 1);
});
