import assert from "node:assert/strict";
import test from "node:test";
import {
  GRILL_TIMELINE_DATA_MAX_BYTES,
  GRILL_TOOL,
  buildGrillCardFromTool,
  encodeGrillReceipt,
  findGrillReceipt,
  grillCardSchema,
  grillRoundInputSchema,
  grillTimelineItemId,
  inferRecommendedOption,
  isGrillToolName,
  normalizeOptionKey,
  normalizeQuestionId,
  prepareGrillCardForTimeline,
} from "./contract";

test("isGrillToolName matches bare and provider-prefixed tool names", () => {
  assert.equal(isGrillToolName(GRILL_TOOL), true);
  assert.equal(isGrillToolName("mcp__paseo__grill_round"), true);
  assert.equal(isGrillToolName("paseo.grill_round"), true);
  assert.equal(isGrillToolName("paseo_grill_round"), true);
  assert.equal(isGrillToolName("other_tool"), false);
  assert.equal(isGrillToolName("mygrill_round"), false);
});

test("findGrillReceipt extracts receipt from string, nested arrays, and objects", () => {
  const receipt = { roundId: "r-123", at: "2026-12-09T18:00:00.000Z" };
  const encoded = `Grill card shown.\n\n${encodeGrillReceipt(receipt)}`;
  assert.deepEqual(findGrillReceipt(encoded), receipt);
  assert.deepEqual(findGrillReceipt([{ type: "text", text: encoded }]), receipt);
  assert.deepEqual(findGrillReceipt({ content: [{ text: encoded }] }), receipt);
  assert.equal(findGrillReceipt("No receipt here"), null);
});

test("normalizeQuestionId and normalizeOptionKey handle common LLM variations", () => {
  assert.equal(normalizeQuestionId("1"), "Q1");
  assert.equal(normalizeQuestionId("q34"), "Q34");
  assert.equal(normalizeQuestionId("Q2a"), "Q2a");
  assert.equal(normalizeOptionKey("(a)"), "A");
  assert.equal(normalizeOptionKey("b)"), "B");
  assert.equal(normalizeOptionKey("C."), "C");
});

test("grillRoundInputSchema validates structured tool calls and rejects empty question arrays", () => {
  const ok = grillRoundInputSchema.safeParse({
    roundLabel: "Grill · Auth",
    intro: "Verified current session behavior in `auth.ts`.",
    questions: [
      {
        id: "Q1",
        title: "Session lifetime",
        body: "Today sessions end when the tab closes.",
        options: [
          { key: "A", label: "30 days idle timeout" },
          { key: "B", label: "7 days fixed" },
        ],
        recommendedOption: "A",
        recommendation: "30 days idle matches the refresh token TTL.",
      },
    ],
  });
  assert.equal(ok.success, true);

  const bad = grillRoundInputSchema.safeParse({ questions: [] });
  assert.equal(bad.success, false);
});

test("buildGrillCardFromTool normalizes IDs, options, recommendations, and synthesizes Raw markdown", () => {
  const rawInput = JSON.stringify({
    roundLabel: "Grill · Round 2",
    intro: "Two open decisions remain.",
    questions: [
      {
        id: "34",
        title: "Queue backend",
        body: "Which backend processes webhooks?",
        options: [
          { key: "(a)", label: "Postgres SKIP LOCKED" },
          { key: "(b)", label: "Redis Streams" },
        ],
        recommendedOption: "(a)",
        recommendation: "Keeps one database to operate.",
      },
      {
        id: "q35",
        title: "Retry policy",
        options: [
          { key: "a", label: "Exponential backoff" },
          { key: "b", label: "Fixed 5s delay" },
        ],
        recommendation: "(a) e (b). Combine backoff with a cap.",
      },
      {
        id: "Q35",
        title: "Duplicate ID guard",
        recommendation: "Deduplicate cleanly.",
      },
    ],
    outro: "Reply when ready.",
  });

  const card = buildGrillCardFromTool(rawInput, {
    roundId: "round-uuid-1",
    at: "2026-12-09T18:00:00.000Z",
  });
  assert.ok(card);
  assert.equal(card.roundId, "round-uuid-1");
  assert.equal(card.roundLabel, "Grill · Round 2");
  assert.equal(card.intro, "Two open decisions remain.");
  assert.equal(card.outro, "Reply when ready.");
  assert.equal(card.streaming, false);
  assert.equal(card.questions.length, 3);

  assert.equal(card.questions[0].id, "Q34");
  assert.deepEqual(
    card.questions[0].options.map((o) => o.key),
    ["A", "B"],
  );
  assert.equal(card.questions[0].recommendedOption, "A");

  // Multi-option recommendation should NOT falsely pick only A
  assert.equal(card.questions[1].id, "Q35");
  assert.equal(card.questions[1].recommendedOption, null);

  // Duplicate Q35 gets deterministic suffix
  assert.equal(card.questions[2].id, "Q35_2");

  // Raw markdown synthesis preserves structure
  assert.match(card.rawMarkdown, /❓ \*\*Q34 - Queue backend\*\*/);
  assert.match(card.rawMarkdown, /- \(A\) Postgres SKIP LOCKED/);
  assert.match(card.rawMarkdown, /➡️ Keeps one database to operate\./);
});

test("inferRecommendedOption infers single option and ignores multi-option combinations", () => {
  const opts = [
    { key: "A", label: "First" },
    { key: "B", label: "Second" },
  ];
  assert.equal(inferRecommendedOption("(a) — faster", opts), "A");
  assert.equal(inferRecommendedOption("**Recomendo a opção B**", opts), "B");
  assert.equal(inferRecommendedOption("(a) e (b)", opts), null);
  assert.equal(inferRecommendedOption("A + B", opts), null);
});

test("buildGrillCardFromTool tolerates null optional fields from providers", () => {
  const card = buildGrillCardFromTool(
    {
      roundLabel: null,
      intro: null,
      outro: null,
      questions: [
        {
          id: "Q1",
          title: "Scope",
          body: null,
          options: null,
          recommendedOption: null,
          recommendation: null,
          callout: null,
        },
      ],
    },
    { roundId: "r-nulls", at: "2026-12-10T23:52:04.004Z", delivery: "timeline" },
  );
  assert.ok(card);
  assert.equal(card.intro, "");
  assert.equal(card.outro, "");
  assert.equal(card.questions[0].body, "");
  assert.deepEqual(card.questions[0].options, []);
  assert.equal(card.questions[0].callout, undefined);
});

test("prepareGrillCardForTimeline strips rawMarkdown and stays within Paseo 64 KB limit", () => {
  const hugeQuestions = Array.from({ length: 30 }, (_, idx) => ({
    id: `Q${idx + 1}`,
    title: `Decision ${idx + 1}`,
    body: "B".repeat(2500),
    options: [
      { key: "A", label: "Option A ".repeat(60) },
      { key: "B", label: "Option B ".repeat(60) },
    ],
    recommendedOption: "A",
    recommendation: "R".repeat(1500),
    callout: "C".repeat(500),
  }));
  const card = buildGrillCardFromTool(
    {
      roundLabel: "Grill · Huge Round",
      intro: "I".repeat(5000),
      questions: hugeQuestions,
      outro: "O".repeat(1000),
    },
    { roundId: "r-huge", at: "2026-12-10T23:52:04.004Z", delivery: "timeline" },
  );
  assert.ok(card);
  const wire = prepareGrillCardForTimeline(card);
  assert.equal(wire.rawMarkdown, "");
  assert.ok(Buffer.byteLength(JSON.stringify(wire), "utf8") <= GRILL_TIMELINE_DATA_MAX_BYTES);
  assert.equal(grillCardSchema.safeParse(wire).success, true);
  assert.equal(grillTimelineItemId("r-huge"), "grill-round:r-huge");
});
