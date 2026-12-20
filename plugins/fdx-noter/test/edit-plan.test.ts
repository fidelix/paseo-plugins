import { test } from "node:test";
import assert from "node:assert/strict";
import { decideEdit, isCommentDirty, normalizeComment, planRestore, planRewrite, submitButtonTone, withChipUrl } from "../client/edit-plan.ts";
import { CHIP_URL } from "../shared/contracts.ts";

test("normalizeComment trims whitespace and normalizes line endings", () => {
  assert.equal(normalizeComment("  hello \r\n world  \n"), "hello\n world");
  assert.equal(normalizeComment("   \n\t  "), "");
});

test("decideEdit treats equivalent whitespace or CRLF as unchanged", () => {
  assert.deepEqual(decideEdit("fix this", "  fix this  "), { kind: "unchanged" });
  assert.deepEqual(decideEdit("line 1\nline 2", "line 1  \r\nline 2\n"), { kind: "unchanged" });
  assert.deepEqual(decideEdit("", "   "), { kind: "unchanged" });
});

test("decideEdit saves modified or cleared comments", () => {
  assert.deepEqual(decideEdit("old", "new"), { kind: "save", comment: "new" });
  assert.deepEqual(decideEdit("", "added"), { kind: "save", comment: "added" });
  assert.deepEqual(decideEdit("remove me", "   "), { kind: "save", comment: "" });
});

test("isCommentDirty detects real edits including clearing a comment", () => {
  assert.equal(isCommentDirty("same", " same "), false);
  assert.equal(isCommentDirty("", ""), false);
  assert.equal(isCommentDirty("old", ""), true);
  assert.equal(isCommentDirty("", "new"), true);
  assert.equal(isCommentDirty("a", "b"), true);
});

test("submitButtonTone stays solid in add mode and mutes only when empty in edit mode", () => {
  assert.equal(submitButtonTone("card", ""), "solid");
  assert.equal(submitButtonTone("card", "note"), "solid");
  assert.equal(submitButtonTone("edit", ""), "muted");
  assert.equal(submitButtonTone("edit", "   \n"), "muted");
  assert.equal(submitButtonTone("edit", "note"), "solid");
});

test("planRewrite preserves order for first, middle, last, and picker-mixed chips", () => {
  const items = [
    { id: "a", identifier: "1", title: "first", text: "[Note 1]\n> first" },
    { id: "p", identifier: "¶", title: "picker", text: "[Note]\n> picked" },
    { id: "b", identifier: "2", title: "second", text: "[Note 2]\n> second" },
    { id: "c", identifier: "3", title: "third", text: "[Note 3]\n> third" },
  ];

  const first = planRewrite(items, "a", "[Note 1]\n> first\nComment: edited");
  assert.deepEqual(first?.removeIds, ["a", "p", "b", "c"]);
  assert.deepEqual(
    first?.addItems.map((item) => item.id),
    ["a", "p", "b", "c"],
  );
  assert.equal(first?.addItems[0]?.title, "first");
  assert.equal(first?.addItems[0]?.text, "[Note 1]\n> first\nComment: edited");
  assert.equal(first?.addItems[1]?.identifier, "¶");

  const middle = planRewrite(items, "b", "[Note 2]\n> second\nComment: mid");
  assert.deepEqual(middle?.removeIds, ["b", "c"]);
  assert.deepEqual(
    middle?.addItems.map((item) => item.id),
    ["b", "c"],
  );
  assert.equal(middle?.addItems[0]?.text, "[Note 2]\n> second\nComment: mid");
  assert.equal(middle?.addItems[1]?.text, "[Note 3]\n> third");

  const last = planRewrite(items, "c", "[Note 3]\n> third\nComment: end");
  assert.deepEqual(last?.removeIds, ["c"]);
  assert.deepEqual(last?.addItems, [{ id: "c", identifier: "3", title: "third", text: "[Note 3]\n> third\nComment: end" }]);
});

test("planRewrite returns null when target chip is missing", () => {
  const items = [{ id: "a", text: "one" }];
  assert.equal(planRewrite(items, "missing", "new"), null);
});

const chip = (id: string, text = `text ${id}`) => ({ id, identifier: id, title: id, text });

test("planRestore puts a deleted chip back in its old place", () => {
  const before = ["a", "p", "b", "c"];
  const restoredMiddle = planRestore([chip("a"), chip("p"), chip("c")], before, chip("b", "[Note 2]"));
  assert.equal(restoredMiddle?.inPlace, true);
  assert.deepEqual(restoredMiddle?.removeIds, ["c"]);
  assert.deepEqual(restoredMiddle?.addItems.map((item) => item.id), ["b", "c"]);
  assert.equal(restoredMiddle?.addItems[0]?.text, "[Note 2]");

  const restoredFirst = planRestore([chip("p"), chip("b"), chip("c")], before, chip("a"));
  assert.deepEqual(restoredFirst?.removeIds, ["p", "b", "c"]);
  assert.deepEqual(restoredFirst?.addItems.map((item) => item.id), ["a", "p", "b", "c"]);

  const restoredLast = planRestore([chip("a"), chip("p"), chip("b")], before, chip("c"));
  assert.deepEqual(restoredLast?.removeIds, []);
  assert.deepEqual(restoredLast?.addItems.map((item) => item.id), ["c"]);
  assert.equal(restoredLast?.inPlace, true);
});

test("planRestore keeps chips added after the delete behind the restored one", () => {
  const plan = planRestore([chip("a"), chip("c"), chip("new")], ["a", "b", "c"], chip("b"));
  assert.equal(plan?.inPlace, true);
  assert.deepEqual(plan?.removeIds, ["c", "new"]);
  assert.deepEqual(plan?.addItems.map((item) => item.id), ["b", "c", "new"]);
});

test("planRestore appends when the kept chips changed in between", () => {
  const removedOther = planRestore([chip("a")], ["a", "b", "c"], chip("b"));
  assert.equal(removedOther?.inPlace, false);
  assert.deepEqual(removedOther?.removeIds, []);
  assert.deepEqual(removedOther?.addItems.map((item) => item.id), ["b"]);

  const reordered = planRestore([chip("c"), chip("a")], ["a", "b", "c"], chip("b"));
  assert.equal(reordered?.inPlace, false);

  const unknown = planRestore([chip("a")], ["a"], chip("z"));
  assert.equal(unknown?.inPlace, false, "no snapshot of the chip: append");
});

test("planRestore carries the text it is given, so an unsaved comment comes back", () => {
  const dirty = "[Note 2]\n> quote\nComment: typed before delete";
  const plan = planRestore([chip("a")], ["a", "b"], chip("b", dirty));
  assert.equal(plan?.addItems[0]?.text, dirty);
});

test("planRestore does nothing when the chip is already back", () => {
  assert.equal(planRestore([chip("a"), chip("b")], ["a", "b"], chip("b")), null);
});

test("withChipUrl moves re-attached chips from an old URL to CHIP_URL", () => {
  const items = [
    { id: "a", text: "1", url: "paseo-annotate://annotation/a" },
    { id: "b", text: "2", url: "paseo-annotate://paragraph/p-1" },
    { id: "c", text: "3", url: CHIP_URL },
  ];
  const rewrite = withChipUrl(planRewrite(items, "a", "edited")!, CHIP_URL);
  assert.deepEqual(rewrite.removeIds, ["a", "b", "c"]);
  assert.deepEqual(rewrite.addItems.map((item) => item.url), [CHIP_URL, CHIP_URL, CHIP_URL]);
  assert.equal(rewrite.addItems[0]!.text, "edited");
  assert.equal(items[0]!.url, "paseo-annotate://annotation/a", "input untouched");
});

test("withChipUrl normalizes the URL of a restored chip and the tail it re-attaches", () => {
  const items = [
    { id: "a", text: "1", url: "paseo-annotate://annotation/a" },
    { id: "c", text: "3", url: "paseo-annotate://annotation/c" },
  ];
  const restored = { id: "b", text: "2", url: "paseo-annotate://annotation/b" };
  const inPlace = withChipUrl(planRestore(items, ["a", "b", "c"], restored)!, CHIP_URL);
  assert.equal(inPlace.inPlace, true);
  assert.deepEqual(inPlace.addItems.map((item) => [item.id, item.url]), [["b", CHIP_URL], ["c", CHIP_URL]]);
  const appended = withChipUrl(planRestore(items, ["x", "b"], restored)!, CHIP_URL);
  assert.equal(appended.inPlace, false);
  assert.deepEqual(appended.addItems.map((item) => [item.id, item.url]), [["b", CHIP_URL]]);
});
