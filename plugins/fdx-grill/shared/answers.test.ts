import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_ANSWER,
  answerSummaryChip,
  buildGrillAttachmentItem,
  countAnswered,
  formatGrillAnswers,
  selectQuestionChoice,
  setQuestionNote,
  type RoundAnswers,
} from "./answers";
import type { GrillQuestion } from "./contract";

const QUESTIONS: GrillQuestion[] = [
  {
    id: "Q34",
    title: "API pagination",
    body: "How to paginate?",
    options: [
      { key: "A", label: "Cursor" },
      { key: "B", label: "Offset" },
    ],
    recommendedOption: "A",
    recommendation: "(a) avoids duplicates",
  },
  {
    id: "Q35",
    title: "Queue backend",
    body: "Which queue?",
    options: [
      { key: "A", label: "Postgres" },
      { key: "B", label: "Redis" },
    ],
    recommendedOption: "A",
    recommendation: "(a) simpler ops",
  },
  {
    id: "Q36",
    title: "Session TTL",
    body: "How long should sessions live?",
    options: [],
    recommendedOption: null,
    recommendation: "30 days idle, 180 days max",
  },
  {
    id: "Q37",
    title: "Audit log retention",
    body: "Keep forever?",
    options: [],
    recommendedOption: null,
    recommendation: "Keep 1 year in Postgres, archive to R2",
  },
];

test("an option alone answers the question, including a non-recommended choice", () => {
  const picked = selectQuestionChoice(QUESTIONS[0], EMPTY_ANSWER, "b");
  assert.equal(countAnswered(QUESTIONS, { Q34: picked }), 1);
  assert.equal(formatGrillAnswers(QUESTIONS, { Q34: picked }, "compact"), "Q34 - B");
  assert.deepEqual(selectQuestionChoice(QUESTIONS[0], picked, "B"), EMPTY_ANSWER);
});

test("notes survive revising or clearing a choice", () => {
  const custom = setQuestionNote(EMPTY_ANSWER, "only for admins");
  const picked = selectQuestionChoice(QUESTIONS[0], custom, "A");
  assert.equal(answerSummaryChip(picked), "A + note");
  const revised = selectQuestionChoice(QUESTIONS[0], picked, "B");
  assert.equal(revised.note, custom.note);
  assert.deepEqual(selectQuestionChoice(QUESTIONS[0], revised, "B"), custom);
});

test("note-only answers work even on questions without options", () => {
  const custom = setQuestionNote(EMPTY_ANSWER, "30 days");
  assert.equal(countAnswered(QUESTIONS, { Q36: custom }), 1);
  assert.equal(answerSummaryChip(custom), "Note");
  assert.equal(countAnswered(QUESTIONS, { Q36: setQuestionNote(custom, "  ") }), 0);
});

test("formats ultra-simple compact answers and JSON answers", () => {
  const answers: RoundAnswers = {
    Q34: { choice: "A", note: "" },
    Q35: { choice: "B", note: "use streams" },
    Q36: { choice: null, note: "30 days" },
    Q37: { choice: null, note: "90 days in Postgres" },
  };

  const compact = formatGrillAnswers(QUESTIONS, answers, "compact");
  assert.equal(
    compact,
    ["Q34 - A", "Q35 - B (use streams)", "Q36 - 30 days", "Q37 - 90 days in Postgres"].join("\n"),
  );

  const jsonStr = formatGrillAnswers(QUESTIONS, answers, "json");
  assert.deepEqual(JSON.parse(jsonStr), {
    Q34: "A",
    Q35: { choice: "B", note: "use streams" },
    Q36: "30 days",
    Q37: "90 days in Postgres",
  });
});

test("builds a clean Paseo composer attachment item when answers exist", () => {
  const empty = buildGrillAttachmentItem({ roundId: "r1", questions: QUESTIONS }, {}, "compact");
  assert.equal(empty, null);

  const item = buildGrillAttachmentItem(
    { roundId: "r1", questions: QUESTIONS },
    { Q34: { choice: "A", note: "" }, Q35: { choice: "B", note: "" } },
    "compact",
  );
  assert.ok(item);
  assert.equal(item.identifier, "Grill");
  assert.equal(item.title, "2/4 (Q34: A · Q35: B)");
  assert.equal(item.text, "Q34 - A\nQ35 - B");
});
