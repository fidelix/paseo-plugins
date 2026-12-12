import assert from "node:assert/strict";
import test from "node:test";
import { messages } from "./client/i18n";
import { archiveHoldReason, byIndicator, indicatorToUrgency, normalizeIndicator, STATUS_ORDER, STATUS_TITLES } from "./client/workspace-status";

test("every status has a valid row label and section title in every sidebar locale", () => {
  for (const indicator of STATUS_ORDER) {
    assert.equal(byIndicator({ indicator }), indicator);
    const title = STATUS_TITLES[indicator];
    messages.message("a11y.status", { status: messages.resources.en.status[indicator] });
    messages.message(`status.${indicator}`);
    messages.message(title);
    for (const [locale, resource] of Object.entries(messages.resources)) {
      const key = title.slice("statusSection.".length);
      assert.ok(typeof resource.status === "object" && Object.hasOwn(resource.status, indicator), `${locale}: status.${indicator}`);
      assert.ok(typeof resource.statusSection === "object" && Object.hasOwn(resource.statusSection, key), `${locale}: ${title}`);
    }
  }
});

test("waiting stays visible, active in family rollups and out of default archives", () => {
  assert.deepEqual(STATUS_ORDER, ["needs_input", "failed", "attention", "running", "waiting", "done"]);
  assert.equal(indicatorToUrgency("waiting"), "running");
  assert.equal(archiveHoldReason("waiting"), "waiting");
  assert.deepEqual(STATUS_ORDER.filter((indicator) => !archiveHoldReason(indicator)), ["failed", "attention", "done"]);
});

test("unrecognized host states use a safe translated section, never an unchecked message key", () => {
  for (const raw of ["future_status", "constructor", "__proto__", ""]) {
    const indicator = normalizeIndicator(raw);
    assert.equal(indicator, "waiting");
    messages.message(`status.${indicator}`);
    assert.equal(indicatorToUrgency(raw), "running");
    assert.ok(archiveHoldReason(indicator));
  }
  assert.equal(indicatorToUrgency(undefined), "idle");
});
