import assert from "node:assert/strict";
import { test } from "node:test";
import { sentNotesCss, summaryKindsCss } from "../client/dom/host.ts";

test("missing-card summaries scope and escape note text as CSS strings", () => {
  const css = sentNotesCss("queued", ['#1 "quote"', "#2 comment"]);
  assert.ok(css.startsWith('[data-message-id="queued"] [data-testid="user-message"] > :first-child > :first-child::before'));
  assert.ok(css.includes(String.raw`content: "#1 \"quote\"\a #2 comment";`));
});

const kinds = '[data-testid="attachment-summary"] > :nth-child(3)';
const rule = " { display: none !important; }";

test("no quote targets means no summary stylesheet", () => {
  assert.equal(summaryKindsCss([], []), "");
});

test("composer rules require the exact selected agent, its pane and attachment tray", () => {
  const css = summaryKindsCss(["a"], []);
  assert.equal(css, '[data-testid^="workspace-pane-"]:has([data-testid="workspace-tab-agent_a"][aria-selected="true"]) ' +
    '[data-testid="composer-attachment-tray"] ' + kinds + rule);
  assert.ok(!css.includes("workspace-tab-agent_b"));
  assert.ok(!css.includes("user-message"));
});

test("sent rules only affect summaries inside the bound user message", () => {
  const css = summaryKindsCss([], ["sent-2"]);
  assert.equal(css, '[data-message-id="sent-2"] [data-testid="user-message"] ' + kinds + rule);
  assert.ok(!css.includes("sent-1"));
  assert.ok(!css.includes("composer-attachment-tray"));
});

test("each selector in a combined rule keeps its own scope", () => {
  const scopes = [
    summaryKindsCss(["a"], []), summaryKindsCss(["b"], []),
    summaryKindsCss([], ["m1"]), summaryKindsCss([], ["m2"]),
  ];
  assert.equal(summaryKindsCss(["a", "b"], ["m1", "m2"]),
    scopes.map(css => css.slice(0, -rule.length)).join(",\n") + rule);
});

test("quoted IDs escape CSS delimiters and controls without swallowing following hex digits", () => {
  const id = 'a\\b"]\n3\r\f\t\u0000\u007f\u2028f';
  const escaped = 'a\\\\b\\"]\\a 3\\d \\c \\9 \\0 \\7f \\2028 f';
  const css = summaryKindsCss([id], [id]);
  assert.ok(css.includes('[data-testid="workspace-tab-agent_' + escaped + '"][aria-selected="true"]'));
  assert.ok(css.includes('[data-message-id="' + escaped + '"]'));
  assert.equal(css.split("\n").length, 2);
});
