import { test } from "node:test";
import assert from "node:assert/strict";
import { captureAnchor, findAnchor, findBestAnchor, matchAnchor } from "../client/anchor.ts";

const text = "사과가 좋다. 배가 좋다. 사과가 좋다. 감이 좋다.";

test("finds the same repeat it was taken from", () => {
  const second = text.lastIndexOf("사과가 좋다");
  const anchor = captureAnchor(text, second, second + "사과가 좋다".length);
  assert.equal(findAnchor(text, anchor), second);
});

test("survives text appended while streaming", () => {
  const start = text.indexOf("감이");
  const anchor = captureAnchor(text, start, start + 2);
  assert.equal(findAnchor(text + " 그리고 더", anchor), start);
});

test("survives a changed suffix by falling back to the prefix", () => {
  const partial = "첫 문장. 둘째 문장이 아직";
  const start = partial.indexOf("둘째");
  const anchor = captureAnchor(partial, start, start + 2);
  assert.equal(findAnchor("첫 문장. 둘째 문장이 완성됐다.", anchor), start);
});

test("falls back to the closest bare match when context is gone", () => {
  const anchor = { anchorText: "좋다", prefix: "없는", suffix: "문맥", startOffset: 14 };
  assert.equal(findAnchor(text, anchor), text.indexOf("좋다", 10));
});

test("returns -1 when the text is gone", () => {
  const anchor = captureAnchor(text, 0, 3);
  assert.equal(findAnchor("전혀 다른 답변", anchor), -1);
  assert.equal(findAnchor(text, { ...anchor, anchorText: "" }), -1);
});

const after = "결과 요약. 사과가 좋다 그리고 끝.";

test("a later body's strict match beats an earlier body's bare match", () => {
  const start = after.indexOf("사과가 좋다");
  const anchor = captureAnchor(after, start, start + "사과가 좋다".length);
  const best = findBestAnchor(["사과가 좋다는 말", after], anchor);
  assert.deepEqual(best, { index: 1, offset: start, tier: 0 });

  const prefixOnly = { ...anchor, suffix: "바뀐 뒤" };
  assert.deepEqual(findBestAnchor(["사과가 좋다는 말", after], prefixOnly), { index: 1, offset: start, tier: 1 });

  const suffixOnly = { ...anchor, prefix: "바뀐 앞" };
  assert.deepEqual(findBestAnchor(["사과가 좋다는 말", after], suffixOnly), { index: 1, offset: start, tier: 2 });
});

test("a later body's prefix match beats an earlier body's suffix match", () => {
  const anchor = { anchorText: "사과", prefix: "빨간 ", suffix: " 를 고른다", startOffset: 3 };
  const earlier = "초록 사과 를 고른다";
  const later = "빨간 사과 는 없다";
  assert.equal(matchAnchor(earlier, anchor)?.tier, 2);
  assert.deepEqual(findBestAnchor([earlier, later], anchor), { index: 1, offset: 3, tier: 1 });
});

test("a tie in tier goes to the earlier body", () => {
  const anchor = { anchorText: "좋다", prefix: "없는", suffix: "문맥", startOffset: 0 };
  assert.deepEqual(findBestAnchor(["배가 좋다", "감이 좋다"], anchor), { index: 0, offset: 3, tier: 3 });
});

test("an anchor with no context counts as bare, not as a strict match", () => {
  const anchor = { anchorText: "좋다", prefix: "", suffix: "", startOffset: 0 };
  assert.deepEqual(matchAnchor("배가 좋다", anchor), { offset: 3, tier: 3 });
  const prefixOnly = { anchorText: "좋다", prefix: "배가 ", suffix: "", startOffset: 3 };
  assert.deepEqual(matchAnchor("배가 좋다", prefixOnly), { offset: 3, tier: 1 });
  const suffixOnly = { anchorText: "배가", prefix: "", suffix: " 좋다", startOffset: 0 };
  assert.deepEqual(matchAnchor("배가 좋다", suffixOnly), { offset: 0, tier: 2 });
  // An empty context must not let an earlier bare match outrank a later one that kept its prefix.
  const later = { anchorText: "좋다", prefix: "감이 ", suffix: "", startOffset: 3 };
  assert.deepEqual(findBestAnchor(["배가 좋다", "감이 좋다"], later), { index: 1, offset: 3, tier: 1 });
});

test("one body gives the same offset as findAnchor", () => {
  const anchors = [
    captureAnchor(text, text.lastIndexOf("사과가 좋다"), text.lastIndexOf("사과가 좋다") + 6),
    captureAnchor(text, text.indexOf("감이"), text.indexOf("감이") + 2),
    { anchorText: "좋다", prefix: "없는", suffix: "문맥", startOffset: 14 },
    { anchorText: "좋다", prefix: "", suffix: "", startOffset: 20 },
  ];
  for (const haystack of [text, text + " 그리고 더", "첫 문장. 둘째"]) {
    for (const anchor of anchors) {
      const best = findBestAnchor([haystack], anchor);
      assert.equal(best ? best.offset : -1, findAnchor(haystack, anchor));
      assert.equal(best?.index ?? 0, 0);
    }
  }
});

test("returns null when no body has the text", () => {
  const anchor = captureAnchor(text, 0, 3);
  assert.equal(findBestAnchor(["전혀 다른 답변", "또 다른 답변"], anchor), null);
  assert.equal(findBestAnchor([], anchor), null);
  assert.equal(matchAnchor(text, { ...anchor, anchorText: "" }), null);
});
