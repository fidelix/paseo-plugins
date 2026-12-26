import assert from "node:assert/strict";
import test from "node:test";
import type { DisplaySettings } from "./shared/display-settings";
import { previewEdit } from "./shared/preview-edit";

const initial = {
  fields: { pullRequest: "line2", host: "line2", checks: "line2" },
  checksDisplay: "none",
  showHosts: false,
  showLastActivity: true,
} as DisplaySettings;

test("undo restores only the edited field and respects newer edits", () => {
  const change = previewEdit(initial, "pullRequest", "hidden");
  const hidden = change.apply(initial);
  assert.equal(hidden.fields.pullRequest, "hidden");
  const updated = { ...hidden, showLastActivity: false };
  assert.deepEqual(change.apply(updated, true), { ...initial, showLastActivity: false });
  const moved = previewEdit(updated, "pullRequest", "line3").apply(updated);
  assert.equal(moved.fields.pullRequest, "line3");
  assert.equal(change.apply(moved, true), moved);
  assert.equal(change.apply(moved), moved);
});

test("restoring checks or hosts also enables their display and is reversible", () => {
  for (const field of ["host", "checks"] as const) {
    const edit = previewEdit(initial, field, "line2");
    const visible = edit.apply(initial);
    if (field === "host") assert.equal(visible.showHosts, true);
    else assert.equal(visible.checksDisplay, "iconAndText");
    assert.deepEqual(edit.apply(visible, true), initial);
  }
});

test("last activity visibility is independent of secondary lines", () => {
  const edit = previewEdit(initial, "activity", "hidden");
  const hidden = edit.apply(initial);
  assert.equal(hidden.showLastActivity, false);
  assert.equal(hidden.fields, initial.fields);
  assert.deepEqual(previewEdit(hidden, "activity", "line2").apply(hidden), initial);
  assert.deepEqual(edit.apply(hidden, true), initial);
});

test("moving a field changes both its line and relative order in one undoable edit", () => {
  const start: DisplaySettings = { ...initial, fieldOrder: [], fields: { ...initial.fields, host: "line3" } };
  const edit = previewEdit(start, "pullRequest", "line3", { anchor: "host", side: "before" });
  const moved = edit.apply(start);
  assert.deepEqual(moved.fieldOrder.slice(0, 2), ["pullRequest", "host"]);
  assert.equal(moved.fields.pullRequest, "line3");
  assert.deepEqual(edit.apply(moved, true), start);
  const later = previewEdit(moved, "checks", "line3", { anchor: "host", side: "after" }).apply(moved);
  assert.deepEqual(later.fieldOrder.slice(0, 3), ["pullRequest", "host", "checks"]);
  assert.equal(edit.apply(later, true), later);
});

test("partial orders include new fields once and support moving plugin badges", () => {
  const start: DisplaySettings = { ...initial, fieldOrder: ["host", "host"] };
  const moved = previewEdit(start, "pluginBadges", "line2", { anchor: "host", side: "before" }).apply(start);
  assert.deepEqual(moved.fieldOrder.slice(0, 2), ["pluginBadges", "host"]);
  assert.equal(moved.fieldOrder.filter((field) => field === "host").length, 1);
  assert.ok(moved.fieldOrder.includes("labels"));
});
