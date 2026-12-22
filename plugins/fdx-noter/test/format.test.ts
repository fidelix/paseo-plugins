import { test } from "node:test";
import assert from "node:assert/strict";
import { chipTitle, formatForAgent, formatQuote } from "../shared/format.ts";

test("prose quote with a one-line comment", () => {
  assert.equal(
    formatForAgent({ number: 2, quote: "  첫 줄\n둘째 줄  ", code: null, comment: "이거 왜 이래?" }),
    "[Note 2]\n> 첫 줄\n> 둘째 줄\nComment: 이거 왜 이래?",
  );
});

test("empty comment is left out", () => {
  assert.equal(formatForAgent({ number: 1, quote: "a", code: null, comment: "  \n " }), "[Note 1]\n> a");
});

test("multi-line comment goes under the label", () => {
  assert.equal(
    formatForAgent({ number: 1, quote: "a", code: null, comment: "x\ny" }),
    "[Note 1]\n> a\nComment:\nx\ny",
  );
});

test("blank lines inside a quote stay quoted", () => {
  assert.equal(formatQuote("a\n\nb", null), "> a\n>\n> b");
});

test("multi-line code uses a fence longer than any backtick run", () => {
  assert.equal(formatQuote("const a = 1;\n```\nx", { language: "ts" }), "````ts\nconst a = 1;\n```\nx\n````");
  assert.equal(formatQuote("a\nb", { language: null }), "```\na\nb\n```");
});

test("one-line code becomes a quoted code span", () => {
  assert.equal(formatQuote("a`b", { language: null }), "> ``a`b``");
  assert.equal(formatQuote("`x`", { language: null }), "> `` `x` ``");
});

test("chip title is one line and clipped by characters", () => {
  assert.equal(chipTitle("가나다\n라마바", 40), "가나다 라마바");
  assert.equal(chipTitle("가".repeat(50), 10), "가".repeat(9) + "…");
});

test("picker chips have no number", () => {
  assert.equal(formatForAgent({ number: null, quote: "a", code: null, comment: "" }), "[Note]\n> a");
});

test("plain text drops Markdown markers", async () => {
  const { plainText } = await import("../shared/format.ts");
  assert.equal(plainText("## 제목"), "제목");
  assert.equal(plainText("사과는 **빨갛고** `노랗다` [링크](https://x)"), "사과는 빨갛고 노랗다 링크");
  assert.equal(plainText("- 하나\n- 둘").replace(/\n/g, " "), "하나 둘");
  assert.equal(plainText("```ts\nconst a = 1;\n```").trim(), "const a = 1;");
});

test("includes section, match index, and surrounding context between quote and comment", () => {
  assert.equal(
    formatForAgent({
      number: 1,
      quote: "**리뷰 초안**",
      code: null,
      context: {
        section: "Findings > Finding 1",
        before: "…이전 결제 수단이 그대로 노출됩니다.",
        after: "onSuccess에서 invalidate()를 호출해 주세요…",
        match: { index: 1, total: 3 },
      },
      comment: "이거 리뷰로 대신 남겨줘",
    }),
    [
      "[Note 1]",
      "> **리뷰 초안**",
      "Section: Findings > Finding 1",
      "Context (match 1 of 3 in that reply): …이전 결제 수단이 그대로 노출됩니다. ⟦리뷰 초안⟧ onSuccess에서 invalidate()를 호출해 주세요…",
      "Comment: 이거 리뷰로 대신 남겨줘",
    ].join("\n"),
  );
});

test("omits section and match qualifier when absent", () => {
  assert.equal(
    formatForAgent({
      number: 1,
      quote: "onSuccess",
      code: { language: null },
      context: {
        section: null,
        before: "",
        after: "콜백에서 캐시를 무효화합니다.",
        match: null,
      },
      comment: "",
    }),
    "[Note 1]\n> `onSuccess`\nContext: ⟦onSuccess⟧ 콜백에서 캐시를 무효화합니다.",
  );
});

test("handles match-only context when no surrounding text exists", () => {
  assert.equal(
    formatForAgent({
      number: 2,
      quote: "확인",
      code: null,
      context: {
        section: null,
        before: "",
        after: "",
        match: { index: 2, total: 2 },
      },
      comment: "",
    }),
    "[Note 2]\n> 확인\nContext: match 2 of 2 in that reply",
  );
});

test("null context produces the exact same output as omitted context", () => {
  const withoutContext = formatForAgent({ number: 1, quote: "hello", code: null, comment: "note" });
  const withNull = formatForAgent({ number: 1, quote: "hello", code: null, context: null, comment: "note" });
  assert.equal(withNull, withoutContext);
});

test("a label goes on the header, its tip and images before the comment", () => {
  assert.equal(
    formatForAgent({
      number: 3,
      quote: "retry 3 times",
      code: null,
      comment: "the webhook path needs fewer",
      label: { emoji: "🔍", text: "Verify this", tip: "Check it against\nthe code." },
      images: ["/tmp/fdx-noter/a.png", "/tmp/fdx-noter/b.png"],
    }),
    [
      "[Note 3] 🔍 Verify this",
      "> retry 3 times",
      "Instruction: Check it against the code.",
      "Image: /tmp/fdx-noter/a.png",
      "Image: /tmp/fdx-noter/b.png",
      "Comment: the webhook path needs fewer",
    ].join("\n"),
  );
});

test("a reaction alone is a header and the quote", () => {
  assert.equal(
    formatForAgent({ number: 1, quote: "a", code: null, comment: "", label: { emoji: "👍", text: "Looks good" } }),
    "[Note 1] 👍 Looks good\n> a",
  );
});
