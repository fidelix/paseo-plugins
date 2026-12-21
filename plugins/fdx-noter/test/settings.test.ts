import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PREFS, noterSettings } from "../shared/settings.ts";

test("auto-save is on by default", () => {
  assert.equal(DEFAULT_PREFS.autoSave, true);
});

test("preferences saved by version 1 come back with auto-save on and the rest kept", async () => {
  const stored = { ...DEFAULT_PREFS, autoSave: false, voice: "auto" };
  const migrated = await noterSettings.migrate!(stored, 1);
  assert.deepEqual(migrated, { ...stored, autoSave: true });
  assert.equal(await noterSettings.migrate!(stored, 2), stored);
});
