import { test } from "node:test";
import assert from "node:assert/strict";
import { paragraphKey, splitParagraphs } from "../shared/paragraphs.ts";

test("splits on blank lines but keeps fenced code whole", () => {
  const text = "첫 문단\n이어짐\n\n```ts\na\n\nb\n```\n\n- 목록\n- 둘째\n";
  assert.deepEqual(splitParagraphs(text), ["첫 문단\n이어짐", "```ts\na\n\nb\n```", "- 목록\n- 둘째"]);
});

test("an unclosed fence runs to the end", () => {
  assert.deepEqual(splitParagraphs("a\n\n```\nb\n\nc"), ["a", "```\nb\n\nc"]);
});

test("paragraph keys are stable and differ", () => {
  assert.equal(paragraphKey("abc"), paragraphKey("abc"));
  assert.notEqual(paragraphKey("abc"), paragraphKey("abd"));
});

test("fenced paragraphs become code with their language", async () => {
  const { asQuote } = await import("../shared/paragraphs.ts");
  assert.deepEqual(asQuote("```ts\na\nb\n```"), { quote: "a\nb", code: { language: "ts" } });
  assert.deepEqual(asQuote("그냥 문단"), { quote: "그냥 문단", code: null });
});
