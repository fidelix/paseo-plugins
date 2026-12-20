import { test } from "node:test";
import assert from "node:assert/strict";
import { resources } from "../client/i18n-resources.ts";
import {
  displayQuote,
  identifierNumber,
  matchesDisplayedTitle,
  parseOpenLabel,
  parseSubtitle,
  previewFromAgentText,
  previewFromAnnotation,
} from "../client/preview-plan.ts";
import { formatForAgent } from "../shared/format.ts";

const TITLES = [...new Set(Object.values(resources).map((resource) => resource.source.title))];

test("previewFromAnnotation shows the whole quote and the comment, not the section", () => {
  // A stored annotation carries context.section for the agent; the preview leaves it out.
  const annotation = {
    quote: "  A long passage\nwith two lines  ",
    code: null,
    comment: "  check this ",
    context: { section: "Findings > One", before: "", after: "", match: null },
  };
  const data = previewFromAnnotation(annotation, "Annotation 3");
  assert.deepEqual(data, {
    label: "Annotation 3",
    quote: "A long passage\nwith two lines",
    code: false,
    comment: "check this",
  });
  assert.equal("section" in data, false);
  const bare = previewFromAnnotation({ quote: "x", code: null, comment: "" }, "인용 1");
  assert.equal(bare.comment, "");
});

test("a fenced code quote loses its fence, indentation is kept", () => {
  assert.equal(displayQuote("```ts\n  const a = 1;\n```", true), "  const a = 1;");
  assert.equal(displayQuote("  const a = 1;\n", true), "  const a = 1;");
  const data = previewFromAnnotation({ quote: "```\nx\n```", code: { language: null }, comment: "" }, "Annotation 1");
  assert.equal(data.code, true);
  assert.equal(data.quote, "x");
});

test("previewFromAgentText reads back the quote of a picker chip", () => {
  const prose = formatForAgent({ number: null, quote: "First line\n\nThird line", code: null, comment: "" });
  assert.deepEqual(previewFromAgentText(prose, "Annotation ¶"), {
    label: "Annotation ¶",
    quote: "First line\n\nThird line",
    code: false,
    comment: "",
  });
  const block = formatForAgent({ number: null, quote: "if (a) {\n  b();\n}", code: { language: "ts" }, comment: "" });
  assert.deepEqual(previewFromAgentText(block, "x"), { label: "x", quote: "if (a) {\n  b();\n}", code: true, comment: "" });
  const span = formatForAgent({ number: null, quote: "npm test", code: { language: null }, comment: "" });
  assert.equal(previewFromAgentText(span, "x")?.quote, "npm test");
  assert.equal(previewFromAgentText(span, "x")?.code, true);
  assert.equal(previewFromAgentText("some other plugin text", "x"), null);
});

test("prose quotes show plain text: the comment card preview first, then the Markdown stripped", () => {
  const quote = "Run **bold** with `code` and [the docs](https://example.com/docs).";
  const rendered = "Run bold with code and the docs.";
  const withPreview = previewFromAnnotation({ quote, code: null, comment: "", preview: `  ${rendered}\n` }, "Annotation 1");
  assert.equal(withPreview.quote, rendered);
  assert.equal(withPreview.code, false);
  const legacy = previewFromAnnotation({ quote, code: null, comment: "" }, "Annotation 1");
  assert.equal(legacy.quote, rendered);
  const blank = previewFromAnnotation({ quote, code: null, comment: "", preview: "  " }, "Annotation 1");
  assert.equal(blank.quote, rendered);
  // The text sent to the agent keeps the Markdown.
  assert.match(formatForAgent({ number: 1, quote, code: null, comment: "" }), /\*\*bold\*\* with `code` and \[the docs\]\(https:\/\/example\.com\/docs\)/);
});

test("a quote across blocks keeps its line breaks, as on the comment card", () => {
  // A heading, two list items and a paragraph selected in one drag.
  const quote = "## 검수 결과 (이상 없음)\n\n- 이미지 **미리보기** 확인\n- 링크 수정\n\n모든 플러그인이 정상입니다.";
  // range.toString() joins the text nodes with nothing between blocks.
  const rangeText = "검수 결과 (이상 없음)이미지 미리보기 확인링크 수정모든 플러그인이 정상입니다.";
  // selection.toString() puts line breaks between blocks, and the comment card shows it.
  const preview = "검수 결과 (이상 없음)\n\n이미지 미리보기 확인\n링크 수정\n\n모든 플러그인이 정상입니다.";
  const data = previewFromAnnotation({ quote, code: null, comment: "", preview: `${preview}\n` }, "Annotation 1");
  assert.equal(data.quote, preview);
  assert.equal(data.code, false);

  // An older entry has no preview: the Markdown quote, stripped, keeps its block line breaks
  // (plainText's list rule also takes the blank line before the first item).
  const legacy = previewFromAnnotation({ quote, code: null, comment: "" }, "Annotation 1");
  assert.equal(legacy.quote, "검수 결과 (이상 없음)\n이미지 미리보기 확인\n링크 수정\n\n모든 플러그인이 정상입니다.");
  assert.notEqual(legacy.quote, rangeText);
  for (const line of ["검수 결과 (이상 없음)", "이미지 미리보기 확인", "링크 수정", "모든 플러그인이 정상입니다."]) {
    assert.ok(legacy.quote.split("\n").includes(line), line);
  }

  // A stored entry still carries rangeText for the live-range check; the preview ignores it.
  const both = previewFromAnnotation({ quote, code: null, comment: "", rangeText } as never, "Annotation 1");
  assert.equal(both.quote, legacy.quote);
});

test("code quotes keep their monospace source even with a preview", () => {
  const block = previewFromAnnotation(
    { quote: "```ts\nconst **a** = `b`;\n```", code: { language: "ts" }, comment: "", preview: "const a = b;" },
    "Annotation 2",
  );
  assert.deepEqual([block.quote, block.code], ["const **a** = `b`;", true]);
  const span = previewFromAnnotation({ quote: "a_b**c**", code: { language: null }, comment: "", preview: "a_bc" }, "x");
  assert.deepEqual([span.quote, span.code], ["a_b**c**", true]);
});

test("picker chip prose reads back as plain text, code stays as written", () => {
  const prose = formatForAgent({ number: null, quote: "Use **pnpm** and `node --test`, see [guide](https://x.dev).", code: null, comment: "" });
  assert.deepEqual(previewFromAgentText(prose, "Annotation ¶"), {
    label: "Annotation ¶",
    quote: "Use pnpm and node --test, see guide.",
    code: false,
    comment: "",
  });
  const block = formatForAgent({ number: null, quote: "const x = **y**;\n[a](b)", code: { language: "ts" }, comment: "" });
  assert.equal(previewFromAgentText(block, "x")?.quote, "const x = **y**;\n[a](b)");
  assert.equal(previewFromAgentText(block, "x")?.code, true);
  const span = formatForAgent({ number: null, quote: "**not bold**", code: { language: null }, comment: "" });
  assert.deepEqual([previewFromAgentText(span, "x")?.quote, previewFromAgentText(span, "x")?.code], ["**not bold**", true]);
});

test("parseSubtitle accepts the source title of every app language", () => {
  for (const title of TITLES) {
    assert.deepEqual(parseSubtitle(`${title} 12`, TITLES), { title, identifier: "12" }, title);
    assert.deepEqual(parseSubtitle(`${title} ¶`, TITLES), { title, identifier: "¶" }, title);
  }
  assert.equal(parseSubtitle("PR #12", TITLES), null);
  assert.equal(parseSubtitle("Annotation", TITLES), null);
  assert.equal(parseSubtitle("Annotation 1 2", TITLES), null);
  assert.equal(parseSubtitle("Annotations 1", TITLES), null);
});

test("parseSubtitle prefers the longest title, so a multi-word title is not cut", () => {
  assert.deepEqual(parseSubtitle("تعليق توضيحي 4", TITLES), { title: "تعليق توضيحي", identifier: "4" });
  assert.deepEqual(parseSubtitle("Note Long 4", ["Note", "Note Long"]), { title: "Note Long", identifier: "4" });
});

test("identifierNumber reads numbers only", () => {
  assert.equal(identifierNumber("7"), 7);
  assert.equal(identifierNumber("¶"), null);
  assert.equal(identifierNumber("0"), null);
  assert.equal(identifierNumber("3a"), null);
});

test("parseOpenLabel reads Paseo 0.22.1 openGithub labels in every locale", () => {
  const labels: Record<keyof typeof resources, string> = {
    en: "Open Note 2",
    ko: "인용 2 열기",
    ja: "注釈 2を開く",
    "zh-CN": "打开 批注 2",
    es: "Abrir Anotación 2",
    fr: "Ouvrir Note 2",
    "pt-BR": "Abrir Nota 2",
    ru: "Открыть Аннотация 2",
    ar: "افتح تعليق توضيحي 2",
  };
  for (const locale of Object.keys(labels) as Array<keyof typeof resources>) {
    for (const identifier of ["2", "¶"]) {
      const label = labels[locale].replace("2", identifier);
      assert.deepEqual(parseOpenLabel(label, TITLES), { title: resources[locale].source.title, identifier }, locale);
    }
  }
});

test("a trailing action never permits dropping a word from another source name", () => {
  assert.equal(parseOpenLabel("내 인용 2 열기", TITLES), null);
  assert.equal(parseOpenLabel("コード 注釈 2を開く", TITLES), null);
});

test("chipNames uses detail alone when it contains the original title", () => {
  assert.ok(matchesDisplayedTitle("인용", "인용 2", ["인용 2"]));
  assert.ok(matchesDisplayedTitle("2", "Annotation 2", ["Annotation 2"]));
  assert.ok(!matchesDisplayedTitle("인용", "인용 · 인용 2", ["인용 2"]));
});

test("agent text with a labeled header reads back its quote", () => {
  assert.deepEqual(previewFromAgentText("[Note 2] 👍 Looks good\n> kept as is", "Note 2"), {
    label: "Note 2",
    quote: "kept as is",
    code: false,
    comment: "",
  });
});
