import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_ANSWER,
  acceptRemainingQuestions,
  buildGrillAttachmentItem,
  countAnswered,
  formatGrillAnswers,
  selectQuestionChoice,
  setQuestionNote,
  toggleQuestionAgree,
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

test("toggleQuestionAgree selects recommendedOption when present and preserves typed notes", () => {
  const withNote = setQuestionNote(EMPTY_ANSWER, "only for admin");
  const checked = toggleQuestionAgree(QUESTIONS[0], withNote);
  assert.deepEqual(checked, { agreed: true, choice: "A", note: "only for admin" });

  const unchecked = toggleQuestionAgree(QUESTIONS[0], checked);
  assert.deepEqual(unchecked, { agreed: false, choice: null, note: "only for admin" });
});

test("selectQuestionChoice sets choice and tracks recommendation match", () => {
  const pickedB = selectQuestionChoice(QUESTIONS[1], EMPTY_ANSWER, "b");
  assert.deepEqual(pickedB, { agreed: false, choice: "B", note: "" });

  const pickedA = selectQuestionChoice(QUESTIONS[1], pickedB, "A");
  assert.deepEqual(pickedA, { agreed: true, choice: "A", note: "" });

  const toggledOff = selectQuestionChoice(QUESTIONS[1], pickedA, "A");
  assert.deepEqual(toggledOff, { agreed: false, choice: null, note: "" });
});

test("acceptRemainingQuestions fills only unanswered items without clobbering custom choices or notes", () => {
  const initial: RoundAnswers = {
    Q35: { agreed: false, choice: "B", note: "" },
    Q37: { agreed: false, choice: null, note: "keep 90 days only" },
  };
  const next = acceptRemainingQuestions(QUESTIONS, initial);
  assert.deepEqual(next.Q34, { agreed: true, choice: "A", note: "" });
  assert.deepEqual(next.Q35, { agreed: false, choice: "B", note: "" });
  assert.deepEqual(next.Q36, { agreed: true, choice: null, note: "" });
  assert.deepEqual(next.Q37, { agreed: false, choice: null, note: "keep 90 days only" });
  assert.equal(countAnswered(QUESTIONS, next), 4);
});

test("formats ultra-simple compact answers and JSON answers", () => {
  const answers: RoundAnswers = {
    Q34: { agreed: true, choice: "A", note: "" },
    Q35: { agreed: false, choice: "B", note: "use streams" },
    Q36: { agreed: true, choice: null, note: "" },
    Q37: { agreed: false, choice: null, note: "90 days in Postgres" },
  };

  const compact = formatGrillAnswers(QUESTIONS, answers, "compact");
  assert.equal(
    compact,
    ["Q34 - A", "Q35 - B (use streams)", "Q36 - OK", "Q37 - 90 days in Postgres"].join("\n"),
  );

  const jsonStr = formatGrillAnswers(QUESTIONS, answers, "json");
  assert.deepEqual(JSON.parse(jsonStr), {
    Q34: "A",
    Q35: { choice: "B", note: "use streams" },
    Q36: "agree",
    Q37: "90 days in Postgres",
  });
});

test("builds a clean Paseo composer attachment item when answers exist", () => {
  const empty = buildGrillAttachmentItem({ roundId: "r1", questions: QUESTIONS }, {}, "compact");
  assert.equal(empty, null);

  const item = buildGrillAttachmentItem(
    { roundId: "r1", questions: QUESTIONS },
    { Q34: { agreed: true, choice: "A", note: "" }, Q35: { agreed: false, choice: "B", note: "" } },
    "compact",
  );
  assert.ok(item);
  assert.equal(item.identifier, "Grill");
  assert.equal(item.title, "2/4 (Q34: A · Q35: B)");
  assert.equal(item.text, "Q34 - A\nQ35 - B");
});
