import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AFTER_BUDGET,
  BEFORE_BUDGET,
  buildQuoteContext,
  countOccurrences,
  shouldIncludeContext,
  withSection,
  type ReplyBlock,
} from "../client/context.ts";

interface BlockSpec {
  headingLevel?: number | null;
  isCode?: boolean;
  text: string;
}

function buildReply(specs: readonly BlockSpec[]): { blocks: ReplyBlock[]; fullText: string } {
  const blocks: ReplyBlock[] = [];
  let fullText = "";
  for (const spec of specs) {
    const start = fullText.length;
    fullText += spec.text;
    blocks.push({
      headingLevel: spec.headingLevel ?? null,
      isCode: spec.isCode ?? false,
      text: spec.text,
      start,
      end: fullText.length,
    });
  }
  return { blocks, fullText };
}

test("disambiguates repeated review-draft labels across findings with section, context, and match index", () => {
  const { blocks, fullText } = buildReply([
    { headingLevel: 2, text: "Findings" },
    { headingLevel: 3, text: "Finding 1" },
    { text: "결제 완료 후 이전 결제 수단이 그대로 노출됩니다." },
    { text: "리뷰 초안" },
    { text: "onSuccess에서 invalidate()를 호출해 캐시를 갱신해 주세요." },
    { headingLevel: 3, text: "Finding 2" },
    { text: "중복 클릭 시 주문 API가 두 번 호출됩니다." },
    { text: "리뷰 초안" },
    { text: "제출 버튼을 mutation 진행 중에는 비활성화해 주세요." },
    { headingLevel: 3, text: "Finding 3" },
    { text: "에러 발생 시 로딩 스피너가 해제되지 않습니다." },
    { text: "리뷰 초안" },
    { text: "finally 블록에서 setLoading(false)를 호출해 주세요." },
  ]);

  const firstStart = fullText.indexOf("리뷰 초안");
  const thirdStart = fullText.lastIndexOf("리뷰 초안");
  const first = buildQuoteContext(blocks, fullText, firstStart, firstStart + "리뷰 초안".length);
  const third = buildQuoteContext(blocks, fullText, thirdStart, thirdStart + "리뷰 초안".length);

  assert.deepEqual(first, {
    section: "Findings > Finding 1",
    before: "결제 완료 후 이전 결제 수단이 그대로 노출됩니다.",
    after: "onSuccess에서 invalidate()를 호출해 캐시를 갱신해 주세요.",
    match: { index: 1, total: 3 },
  });
  assert.deepEqual(third, {
    section: "Findings > Finding 3",
    before: "에러 발생 시 로딩 스피너가 해제되지 않습니다.",
    after: "finally 블록에서 setLoading(false)를 호출해 주세요.",
    match: { index: 3, total: 3 },
  });
});

test("works without headings by preserving block boundaries in before and after", () => {
  const { blocks, fullText } = buildReply([
    { text: "첫 번째 이슈 설명입니다." },
    { text: "리뷰 초안" },
    { text: "첫 번째 제안 문구입니다." },
    { text: "두 번째 이슈 설명입니다." },
    { text: "리뷰 초안" },
    { text: "두 번째 제안 문구입니다." },
  ]);

  const secondStart = fullText.lastIndexOf("리뷰 초안");
  const ctx = buildQuoteContext(blocks, fullText, secondStart, secondStart + "리뷰 초안".length);
  assert.equal(ctx?.section, null);
  assert.ok(ctx?.before.includes("두 번째 이슈 설명입니다."));
  assert.ok(ctx?.after.includes("두 번째 제안 문구입니다."));
  assert.deepEqual(ctx?.match, { index: 2, total: 2 });
});

test("stops collecting before/after at heading boundaries so neighbor sections do not bleed in", () => {
  const { blocks, fullText } = buildReply([
    { headingLevel: 3, text: "Finding 1" },
    { text: "Finding 1의 설명 텍스트입니다." },
    { headingLevel: 3, text: "Finding 2" },
    { text: "리뷰 초안" },
    { text: "Finding 2의 본문입니다." },
    { headingLevel: 3, text: "Finding 3" },
    { text: "Finding 3의 설명 텍스트입니다." },
  ]);

  const start = fullText.indexOf("리뷰 초안");
  const ctx = buildQuoteContext(blocks, fullText, start, start + "리뷰 초안".length);
  assert.deepEqual(ctx, {
    section: "Finding 2",
    before: "",
    after: "Finding 2의 본문입니다.",
    match: null,
  });
});

test("selecting a heading itself reports only parent headings as section", () => {
  const { blocks, fullText } = buildReply([
    { headingLevel: 2, text: "Findings" },
    { headingLevel: 3, text: "Finding 1" },
    { text: "본문 1" },
    { headingLevel: 3, text: "Finding 2" },
    { text: "본문 2" },
  ]);

  const start = fullText.indexOf("Finding 2");
  const ctx = buildQuoteContext(blocks, fullText, start, start + "Finding 2".length);
  assert.equal(ctx?.section, "Findings");
  assert.equal(ctx?.before, "");
  assert.equal(ctx?.after, "본문 2");

  const topStart = fullText.indexOf("Findings");
  const topCtx = buildQuoteContext(blocks, fullText, topStart, topStart + "Findings".length);
  assert.equal(topCtx?.section, null);
});

test("omits context for long unique prose quotes, keeps it when repeated", () => {
  const longUnique = "이 문장은 충분히 길고 답변 안에서 단 한 번만 등장하므로 별도의 문맥이 필요하지 않습니다.";
  const repeated = "이 문장은 길지만 답변 안에서 두 번 반복되므로 어느 쪽인지 문맥으로 구분해야 합니다.";
  const { blocks, fullText } = buildReply([
    { headingLevel: 2, text: "Summary" },
    { text: longUnique },
    { text: "첫 번째 도입." },
    { text: repeated },
    { text: "두 번째 도입." },
    { text: repeated },
  ]);

  const uniqueStart = fullText.indexOf(longUnique);
  assert.equal(buildQuoteContext(blocks, fullText, uniqueStart, uniqueStart + longUnique.length), null);

  const rep2Start = fullText.lastIndexOf(repeated);
  const ctx = buildQuoteContext(blocks, fullText, rep2Start, rep2Start + repeated.length);
  assert.equal(ctx?.section, "Summary");
  assert.deepEqual(ctx?.match, { index: 2, total: 2 });
  assert.ok(ctx?.before.includes("두 번째 도입."));
});

test("omits context when a short quote is the entire reply with no surrounding signals", () => {
  const { blocks, fullText } = buildReply([{ text: "OK" }]);
  assert.equal(buildQuoteContext(blocks, fullText, 0, 2), null);
});

test("clips long surrounding text within budgets with ellipsis", () => {
  const longBefore = "alpha beta gamma ".repeat(10).trim();
  const longAfter = "delta epsilon zeta ".repeat(10).trim();
  const { blocks, fullText } = buildReply([{ text: longBefore }, { text: "target" }, { text: longAfter }]);
  const start = fullText.indexOf("target");
  const ctx = buildQuoteContext(blocks, fullText, start, start + "target".length);
  assert.ok(ctx);
  assert.ok(ctx.before.startsWith("…"));
  assert.ok(Array.from(ctx.before).length <= BEFORE_BUDGET + 1);
  assert.ok(ctx.after.endsWith("…"));
  assert.ok(Array.from(ctx.after).length <= AFTER_BUDGET + 1);
});

test("code block selections capture surrounding lines or preceding explanation", () => {
  const { blocks, fullText } = buildReply([
    { headingLevel: 2, text: "Fix" },
    { text: "아래처럼 에러 처리 블록을 수정합니다." },
    { isCode: true, text: "try {\n  await submit();\n} finally {\n  setLoading(false);\n}" },
    { text: "이렇게 하면 스피너가 남지 않습니다." },
  ]);

  const token = "setLoading(false);";
  const start = fullText.indexOf(token);
  const ctx = buildQuoteContext(blocks, fullText, start, start + token.length);
  assert.equal(ctx?.section, "Fix");
  assert.ok(ctx?.before.includes("finally {"));
  assert.ok(ctx?.after.includes("스피너가 남지 않습니다."));
});

test("countOccurrences and shouldIncludeContext handle edge cases", () => {
  assert.equal(countOccurrences("hello", "", 0), null);
  assert.equal(countOccurrences("hello", "hello", 0), null);
  assert.deepEqual(countOccurrences("a b a b a", "a", 4), { index: 2, total: 3 });
  assert.equal(shouldIncludeContext("line1\nline2", null), false);
  assert.equal(shouldIncludeContext("line1\nline2", { index: 1, total: 2 }), true);
  assert.equal(shouldIncludeContext("짧은 구절", null), true);
});

test("a plugin row's part names the section, even for a long quote", () => {
  assert.equal(withSection(null, null), null);
  assert.deepEqual(withSection(null, "Q3  Where to store it?"), {
    section: "Q3 Where to store it?", before: "", after: "", match: null,
  });
  const context = { section: null, before: "a", after: "b", match: null };
  assert.equal(withSection(context, null), context);
  assert.deepEqual(withSection(context, "Q3"), { ...context, section: "Q3" });
});
