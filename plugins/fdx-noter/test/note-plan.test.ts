import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appendDictation,
  clickAway,
  hasContent,
  isDraftDirty,
  labelPressSaves,
  toggleLabel,
  type NoteDraft,
} from "../client/note-plan.ts";

const up = { emoji: "👍", text: "Looks good" };
const down = { emoji: "👎", text: "Not this" };
const empty: NoteDraft = { comment: "", label: null, images: [] };

test("pressing the active label clears it, another replaces it", () => {
  assert.equal(toggleLabel(null, up), up);
  assert.equal(toggleLabel(up, { ...up }), null);
  assert.equal(toggleLabel(up, down), down);
});

test("a draft has content with text, a label or an image", () => {
  assert.ok(!hasContent(empty));
  assert.ok(!hasContent({ ...empty, comment: "  \n" }));
  assert.ok(hasContent({ ...empty, comment: "why?" }));
  assert.ok(hasContent({ ...empty, label: up }));
  assert.ok(hasContent({ ...empty, images: ["/tmp/a.png"] }));
});

test("an edit is dirty when the comment, label or images change", () => {
  const saved: NoteDraft = { comment: "keep", label: up, images: ["/a.png"] };
  assert.ok(!isDraftDirty(saved, { ...saved, comment: "keep  " }));
  assert.ok(isDraftDirty(saved, { ...saved, comment: "changed" }));
  assert.ok(isDraftDirty(saved, { ...saved, label: down }));
  assert.ok(isDraftDirty(saved, { ...saved, label: null }));
  assert.ok(isDraftDirty(saved, { ...saved, images: [] }));
  assert.ok(isDraftDirty(saved, { ...saved, images: ["/b.png"] }));
});

test("a label on an empty new note is a reaction and saves at once", () => {
  assert.ok(labelPressSaves("card", { ...empty, label: up }, false));
  assert.ok(!labelPressSaves("card", { ...empty, label: null }, false));
  assert.ok(!labelPressSaves("card", { ...empty, label: up, comment: "and also" }, false));
  assert.ok(!labelPressSaves("card", { ...empty, label: up, images: ["/a.png"] }, false));
  assert.ok(!labelPressSaves("card", { ...empty, label: up }, true));
  assert.ok(!labelPressSaves("edit", { ...empty, label: up }, false));
});

test("dictation joins what is typed with one space", () => {
  assert.equal(appendDictation("", "  hello "), "hello");
  assert.equal(appendDictation("first", "second"), "first second");
  assert.equal(appendDictation("first\n", "second"), "first\nsecond");
  assert.equal(appendDictation("first", "   "), "first");
});

test("clicking away closes a clean draft, keeps or saves a dirty one", () => {
  assert.equal(clickAway(false, false), "close");
  assert.equal(clickAway(false, true), "close");
  assert.equal(clickAway(true, false), "keep");
  assert.equal(clickAway(true, true), "save");
});
