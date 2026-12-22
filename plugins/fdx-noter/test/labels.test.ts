import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_LABELS,
  labelDigit,
  labelIndexForDigit,
  labelsFromDrafts,
  MAX_LABELS,
  moveItem,
  sameLabel,
  toneOf,
} from "../shared/labels.ts";

test("the default labels start with the thumbs and fit the Alt digits", () => {
  assert.equal(DEFAULT_LABELS[0]!.emoji, "👍");
  assert.equal(DEFAULT_LABELS[1]!.emoji, "👎");
  assert.ok(DEFAULT_LABELS.length <= MAX_LABELS);
});

test("Alt digits map 1..9 then 0 to the first ten labels", () => {
  assert.equal(labelDigit(0), "1");
  assert.equal(labelDigit(8), "9");
  assert.equal(labelDigit(9), "0");
  assert.equal(labelDigit(10), null);
  assert.equal(labelIndexForDigit("1"), 0);
  assert.equal(labelIndexForDigit("0"), 9);
  assert.equal(labelIndexForDigit("x"), null);
});

test("tones follow the emoji, not the position", () => {
  assert.equal(toneOf({ emoji: "👍", text: "Yes" }), "up");
  assert.equal(toneOf({ emoji: "👎🏽", text: "No" }), "down");
  assert.equal(toneOf({ emoji: "🔍", text: "Verify" }), "label");
  assert.equal(toneOf(null), null);
});

test("editor rows become trimmed labels, and a blank tip is dropped", () => {
  assert.deepEqual(
    labelsFromDrafts([
      { emoji: " 👍 ", text: " Ship it ", tip: "  " },
      { emoji: "🔍", text: "Check", tip: " Look at the code " },
    ]),
    {
      labels: [
        { emoji: "👍", text: "Ship it" },
        { emoji: "🔍", text: "Check", tip: "Look at the code" },
      ],
    },
  );
  const defaults = DEFAULT_LABELS.map((label) => ({ ...label, tip: label.tip ?? "" }));
  assert.deepEqual(labelsFromDrafts(defaults), { labels: DEFAULT_LABELS });
});

test("rows without an emoji or a name are reported, and the list must fit the Alt digits", () => {
  assert.deepEqual(
    labelsFromDrafts([
      { emoji: "👍", text: "Ship it", tip: "" },
      { emoji: "👎", text: " ", tip: "" },
      { emoji: "", text: "Check", tip: "" },
    ]),
    { invalid: [1, 2] },
  );
  assert.deepEqual(labelsFromDrafts([]), { invalid: [] });
  const eleven = Array.from({ length: 11 }, (_, index) => ({ emoji: "⭐", text: `Label ${index}`, tip: "" }));
  assert.deepEqual(labelsFromDrafts(eleven), { invalid: [] });
});

test("moving a label keeps the others in order and ignores moves off the ends", () => {
  assert.deepEqual(moveItem(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
  assert.deepEqual(moveItem(["a", "b", "c"], 0, 1), ["b", "a", "c"]);
  assert.deepEqual(moveItem(["a", "b", "c"], 0, -1), ["a", "b", "c"]);
});

test("labels compare by emoji and text", () => {
  assert.ok(sameLabel({ emoji: "👍", text: "Yes", tip: "a" }, { emoji: "👍", text: "Yes" }));
  assert.ok(!sameLabel({ emoji: "👍", text: "Yes" }, { emoji: "👍", text: "Sure" }));
  assert.ok(sameLabel(null, undefined));
});
