import assert from "node:assert/strict";
import test from "node:test";
import { displaySettings } from "./display-settings";

test("lifecycle progress stays hidden on install and upgrade until explicitly enabled", () => {
  for (const { schema } of [displaySettings.device, displaySettings.host]) {
    assert.equal(schema.parse({}).showStageTrack, false);
    assert.equal(schema.parse({ showStage: true, updatedAt: 42 }).showStageTrack, false);
    assert.equal(schema.parse({ showStageTrack: true }).showStageTrack, true);
  }
});
