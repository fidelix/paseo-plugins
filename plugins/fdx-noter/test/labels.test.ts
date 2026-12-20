import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_LABELS,
  formatLabels,
  labelDigit,
  labelIndexForDigit,
  MAX_LABELS,
  parseLabels,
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

test("labels round-trip through the editable text", () => {
  const text = formatLabels(DEFAULT_LABELS);
  const parsed = parseLabels(text);
  assert.ok("labels" in parsed);
  assert.deepEqual(parsed.labels, DEFAULT_LABELS);
});

test("parsing skips blank lines, trims, and reports the bad line", () => {
  assert.deepEqual(parseLabels("\n 👍  Ship it \n\n🔍 Check | Look at the code \n"), {
    labels: [
      { emoji: "👍", text: "Ship it" },
      { emoji: "🔍", text: "Check", tip: "Look at the code" },
    ],
  });
  const missing = parseLabels("👍 Ship it\n👎");
  assert.ok("error" in missing);
  assert.equal(missing.line, 2);
  assert.ok("error" in parseLabels("  \n"));
  assert.ok("error" in parseLabels(Array.from({ length: 11 }, (_, index) => `⭐ Label ${index}`).join("\n")));
});

test("labels compare by emoji and text", () => {
  assert.ok(sameLabel({ emoji: "👍", text: "Yes", tip: "a" }, { emoji: "👍", text: "Yes" }));
  assert.ok(!sameLabel({ emoji: "👍", text: "Yes" }, { emoji: "👍", text: "Sure" }));
  assert.ok(sameLabel(null, undefined));
});
