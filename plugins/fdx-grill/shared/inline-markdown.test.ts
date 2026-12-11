import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { isSimpleInlineMarkdown, parseInlineMarkdown } from "./inline-markdown";

describe("inline-markdown", () => {
  it("detects simple inline paragraphs vs block-level markdown", () => {
    assert.equal(isSimpleInlineMarkdown("Plain question prompt?"), true);
    assert.equal(
      isSimpleInlineMarkdown(
        "**Chaves próprias da DBolt** — bearer opaco com prefixo (`dbolt_...`) e hash SHA-256.",
      ),
      true,
    );
    assert.equal(isSimpleInlineMarkdown("Line 1\n\nParagraph 2"), false);
    assert.equal(isSimpleInlineMarkdown("Intro:\n- item 1\n- item 2"), false);
    assert.equal(isSimpleInlineMarkdown("```ts\nconst x = 1;\n```"), false);
    assert.equal(isSimpleInlineMarkdown("> blockquote"), false);
    assert.equal(isSimpleInlineMarkdown("## Heading"), false);
    assert.equal(isSimpleInlineMarkdown("| a | b |\n|---|---|\n| 1 | 2 |"), false);
  });

  it("parses bold containing nested inline code and keeps underscore identifiers intact", () => {
    const tokens = parseInlineMarkdown(
      "**Machine user no Zitadel + OAuth 2.0 `client_credentials`** — `client_id` + `client_secret` via `ZITADEL_MANAGEMENT_TOKEN`.",
    );
    assert.deepEqual(tokens, [
      {
        kind: "bold",
        children: [
          { kind: "text", text: "Machine user no Zitadel + OAuth 2.0 " },
          { kind: "code", text: "client_credentials" },
        ],
      },
      { kind: "text", text: " — " },
      { kind: "code", text: "client_id" },
      { kind: "text", text: " + " },
      { kind: "code", text: "client_secret" },
      { kind: "text", text: " via " },
      { kind: "code", text: "ZITADEL_MANAGEMENT_TOKEN" },
      { kind: "text", text: "." },
    ]);
  });

  it("parses links, italic, and strike cleanly without matching backtick contents", () => {
    const tokens = parseInlineMarkdown(
      "Use `a * b` or *fast* ~~old~~ [docs](https://example.com).",
    );
    assert.deepEqual(tokens, [
      { kind: "text", text: "Use " },
      { kind: "code", text: "a * b" },
      { kind: "text", text: " or " },
      { kind: "italic", children: [{ kind: "text", text: "fast" }] },
      { kind: "text", text: " " },
      { kind: "strike", text: "old" },
      { kind: "text", text: " " },
      { kind: "link", label: "docs", url: "https://example.com" },
      { kind: "text", text: "." },
    ]);
  });
});

describe("fdx-grill i18n interpolation syntax", () => {
  it("uses double-brace i18next placeholders everywhere and zero single-brace placeholders", () => {
    const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../client/i18n.ts"), "utf8");
    // Match any `{identifier}` inside quoted strings that is NOT wrapped in `{{identifier}}`.
    const singleBraceMatches = [...source.matchAll(/"[^"]*(?<!\{)\{[a-zA-Z0-9_]+\}(?!\})[^"]*"/g)].map(
      (match) => match[0],
    );
    assert.deepEqual(singleBraceMatches, []);
    assert.match(source, /\{\{answered\}\}\/\{\{total\}\}/);
    assert.match(source, /\{\{count\}\}/);
    assert.match(source, /\{\{id\}\}/);
  });
});
