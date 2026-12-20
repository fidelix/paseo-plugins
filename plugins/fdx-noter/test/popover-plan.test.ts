import assert from "node:assert/strict";
import { test } from "node:test";
import { planRestore, withChipUrl } from "../client/edit-plan.ts";
import { isOwnChip } from "../client/jump-plan.ts";
import { matchesDisplayedTitle, parseOpenLabel } from "../client/preview-plan.ts";
import { draftParts, popoverPlan, rewriteDraft, UNDO_MS } from "../client/popover-plan.ts";
import { resources } from "../client/i18n-resources.ts";
import type { Annotation } from "../client/store.ts";

const titles = Object.values(resources).map(r => r.source.title);
const picker = { id: "p", title: "quote", identifier: "¶", text: "[Note]\n> **passage**",
  resourceType: "annotation", url: "about:blank" };
const numbered = { ...picker, id: "n", identifier: "2", text: "[Note 2]\n> phrase\nComment: note" };

test("compact type alone never establishes ownership", () => {
  const label = { title: "quote", subtitle: "2" };
  const items = [numbered, picker];
  for (const identifier of ["2", "¶"]) {
    const japanese = resources.ja.source.title + " " + identifier + "\u3092\u958b\u304f";
    assert.equal(parseOpenLabel(japanese, titles)?.identifier, identifier);
  }
  for (const openLabel of ["", "Open Issue 2", "Open Issue Note 2", "PR #12", "Open Note 1", "Open Note 2x"]) {
    assert.equal(isOwnChip({ ...label, openLabel }, titles, items), false);
  }
  for (const title of titles) {
    assert.equal(parseOpenLabel(title + " ¶ 열기", titles)?.identifier, "¶");
    assert.ok(isOwnChip({ ...label, openLabel: "Open " + title + " 2" }, titles, items));
    assert.ok(isOwnChip({ title: "quote · " + title + " ¶", subtitle: "¶", openLabel: title + " ¶ 열기" }, titles, items));
  }
  assert.equal(isOwnChip({ ...label, openLabel: "Open Note 2" }, titles, [picker]), false);
});

test("duplicate title matching only accepts complete expansions", () => {
  const details = ["인용 2"];
  assert.ok(matchesDisplayedTitle("제목 · 원문", "제목 · 원문 · 인용 2", details));
  assert.ok(matchesDisplayedTitle("인용", "인용 2", details));
  assert.ok(!matchesDisplayedTitle("제목", "제목 · 원문 · 인용 2", details));
  assert.ok(!matchesDisplayedTitle("제목", "제목 · 인용 1", details));
});

test("list preserves composer order, shows picker text and uses cached plain text", () => {
  const lookup = () => ({ quote: "**raw**", preview: "plain", code: null, comment: "note" } as Annotation);
  const { rows } = popoverPlan([picker, numbered], "인용", lookup);
  assert.deepEqual(rows.map(r => [r.label, r.quote, r.comment, r.numbered]), [
    ["인용 ¶", "passage", "", false], ["인용 2", "plain", "note", true],
  ]);
  assert.equal(popoverPlan([numbered], "인용", () => undefined).rows[0]?.comment, "note");
  assert.ok(popoverPlan([], "인용", lookup, UNDO_MS, 4999).visible);
  assert.ok(!popoverPlan([], "인용", lookup, UNDO_MS, 5000).visible);
});

test("anchorless edits preserve code and context", () => {
  const body = "[Note 2]\n```txt\nComment: literal\n```\nSection: example";
  const text = rewriteDraft(body, "first\nsecond");
  assert.deepEqual(draftParts(text), { body, comment: "first\nsecond" });
  assert.equal(rewriteDraft(text, ""), body);
});

test("Undo restores a middle anchorless chip with its draft and keeps picker order", () => {
  const last = { ...picker, id: "last", url: "legacy" };
  const original = [picker, numbered, last];
  const before = original.map(item => item.id);
  const { rows } = popoverPlan(original, "Note", () => undefined);
  assert.ok(rows[1]?.numbered && !rows[1].annotation);
  const restored = { ...numbered, text: rewriteDraft(numbered.text, "unsaved") };
  const plan = withChipUrl(planRestore([picker, last], before, restored)!, "about:blank");
  assert.deepEqual(plan.removeIds, ["last"]);
  assert.deepEqual([picker, ...plan.addItems].map(item => item.id), before);
  assert.equal(plan.addItems[0]?.text, "[Note 2]\n> phrase\nComment: unsaved");
  assert.ok(plan.addItems.every(item => item.url === "about:blank"));
  assert.deepEqual(planRestore([numbered, last], before, picker)?.addItems, original);
});

test("a labeled header still finds the comment after a fenced quote", () => {
  const body = "[Note 4] 👎 Not this\n```txt\nComment: literal\n```\nInstruction: Drop it.";
  assert.deepEqual(draftParts(body + "\nComment: real"), { body, comment: "real" });
});
