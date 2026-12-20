import { test } from "node:test";
import assert from "node:assert/strict";
import { atEdge, chipSource, estimateTop, isOwnChip, nextDirection } from "../client/jump-plan.ts";
import { resources } from "../client/i18n-resources.ts";

const TITLES = [...new Set(Object.values(resources).map((resource) => resource.source.title))];

test("estimates a far row's position from its share of the list", () => {
  // Row 126 of about 549, list 52 400 px tall, viewport 500 px.
  const top = estimateTop(126, { min: 540, max: 548 }, 52_400, 500)!;
  assert.ok(Math.abs(top - (126 / 549) * 52_400 + 250) < 1);
  assert.equal(estimateTop(544, { min: 540, max: 548 }, 52_400, 500), null, "already mounted");
  assert.equal(estimateTop(null, { min: 540, max: 548 }, 52_400, 500), null);
  assert.equal(estimateTop(0, { min: 540, max: 548 }, 52_400, 500), 0, "clamped at the top");
});

test("heads toward the row, or keeps sweeping when the hint is inside the mounted rows", () => {
  assert.equal(nextDirection(3, { min: 10, max: 20 }, 1), -1);
  assert.equal(nextDirection(30, { min: 10, max: 20 }, -1), 1);
  assert.equal(nextDirection(15, { min: 10, max: 20 }, 1), 1);
  assert.equal(nextDirection(null, { min: 10, max: 20 }, -1), -1);
});

test("knows the real ends of the list", () => {
  assert.equal(atEdge(0, 5000, 500, -1), true);
  assert.equal(atEdge(300, 5000, 500, -1), false);
  assert.equal(atEdge(4500, 5000, 500, 1), true);
  assert.equal(atEdge(4000, 5000, 500, 1), false);
});

test("chipSource reads expanded labels and rejects conflicting identifiers", () => {
  const label = { title: "quote", subtitle: "Note 3" };
  const source = { title: "Note", identifier: "3" };
  assert.deepEqual(chipSource(label, TITLES), source);
  assert.deepEqual(chipSource({ ...label, openLabel: "Open Note 3" }, TITLES), source);
  assert.equal(chipSource({ ...label, openLabel: "Open Note 2" }, TITLES), null);
  assert.equal(chipSource({ ...label, openLabel: "인용 ¶ 열기" }, TITLES), null);
});

test("chipSource requires a matching localized action for an inline identifier", () => {
  const label = { title: "quote", subtitle: "3" };
  assert.deepEqual(chipSource({ ...label, openLabel: "Open Note 3" }, TITLES),
    { title: "Note", identifier: "3" });
  assert.equal(chipSource({ ...label, openLabel: "Open Note 2" }, TITLES), null);
  assert.equal(chipSource(label, TITLES), null);
  assert.equal(chipSource({ ...label, openLabel: "Open issue 3" }, TITLES), null);
  assert.equal(chipSource({ ...label, openLabel: "Open MyNote 3" }, TITLES), null);
  assert.equal(chipSource({ ...label, openLabel: "Open Note 3" }, []), null);
});

test("isOwnChip stops this plugin's numbered and picker chips that the composer holds", () => {
  const attachments = [
    { identifier: "3", title: "first quote" },
    { identifier: "¶", title: "a paragraph" },
  ];
  assert.equal(isOwnChip({ title: "first quote", subtitle: "Note 3" }, TITLES, attachments), true);
  assert.equal(isOwnChip({ title: "a paragraph", subtitle: "Note ¶" }, TITLES, attachments), true);
  assert.equal(isOwnChip({ title: "  first quote ", subtitle: "Note  3" }, TITLES, attachments), true, "whitespace");
});

test("isOwnChip accepts the subtitle of every app language", () => {
  const languages = Object.entries(resources);
  assert.equal(languages.length, 9);
  for (const [language, resource] of languages) {
    const attachments = [{ identifier: "7", title: "quote" }];
    const subtitle = `${resource.source.title} 7`;
    assert.equal(isOwnChip({ title: "quote", subtitle }, TITLES, attachments), true, language);
  }
});

test("isOwnChip never stops another plugin's chip", () => {
  const attachments = [{ identifier: "12", title: "Fix login" }];
  // Same title and identifier, but another source's subtitle.
  assert.equal(isOwnChip({ title: "Fix login", subtitle: "PR #12" }, TITLES, attachments), false);
  assert.equal(isOwnChip({ title: "Fix login", subtitle: "Issue 12" }, TITLES, attachments), false);
});

test("isOwnChip fails open when nothing in the composer matches or the composer is unknown", () => {
  const label = { title: "quote", subtitle: "Note 2" };
  assert.equal(isOwnChip(label, TITLES, null), false, "no composer");
  assert.equal(isOwnChip(label, TITLES, []), false, "no attachments");
  assert.equal(isOwnChip(label, TITLES, [{ identifier: "3", title: "quote" }]), false, "other identifier");
  assert.equal(isOwnChip(label, TITLES, [{ identifier: "2", title: "other" }]), false, "other title");
  assert.equal(isOwnChip(null, TITLES, [{ identifier: "2", title: "quote" }]), false, "no label");
  assert.equal(isOwnChip(label, [], [{ identifier: "2", title: "quote" }]), false, "no titles");
});
