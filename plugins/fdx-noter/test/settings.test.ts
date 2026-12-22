import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PREFS, noterSettings, prefsSchema, SILENCE_OPTIONS_MS } from "../shared/settings.ts";

test("existing settings get five seconds of silence in either dictation mode", () => {
  for (const voice of ["button", "auto"]) {
    const prefs = prefsSchema.parse({ voice, autoSave: false });
    assert.equal(prefs.voiceSilenceMs, 5000);
    assert.equal(prefs.autoSave, false);
    assert.equal(prefs.voice, voice);
  }
});

test("dictation accepts the offered pause durations and rejects invalid timeouts", () => {
  for (const voiceSilenceMs of SILENCE_OPTIONS_MS) {
    assert.equal(prefsSchema.parse({ voiceSilenceMs }).voiceSilenceMs, voiceSilenceMs);
  }
  for (const voiceSilenceMs of [-1, 0, 120000]) {
    assert.equal(prefsSchema.safeParse({ voiceSilenceMs }).success, false);
  }
});

test("auto-save is on by default", () => {
  assert.equal(DEFAULT_PREFS.autoSave, true);
});

test("preferences saved by version 1 come back with auto-save on and the rest kept", async () => {
  const stored = { ...DEFAULT_PREFS, autoSave: false, voice: "auto" };
  const migrated = await noterSettings.migrate!(stored, 1);
  assert.deepEqual(migrated, { ...stored, autoSave: true });
  assert.equal(await noterSettings.migrate!(stored, 2), stored);
});
