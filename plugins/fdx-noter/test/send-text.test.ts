import { test } from "node:test";
import assert from "node:assert/strict";
import { resources } from "../client/i18n-resources.ts";
import { isNotesText, notesText } from "../client/send-text.ts";

const phrase = (count: number) => (count === 1 ? "See my note." : `See my ${count} notes.`);

test("a message made only of notes gets a line of text", () => {
  assert.equal(notesText("", 1, phrase), "See my note.");
  assert.equal(notesText(" \n", 3, phrase), "See my 3 notes.");
});

test("what the user wrote is never replaced", () => {
  assert.equal(notesText("Please fix", 2, phrase), null);
  assert.equal(notesText("See my 2 notes. Then deploy", 2, phrase), null);
  assert.equal(notesText("", 0, phrase), null);
});

test("a withdrawn message's line is recognized and counted again", () => {
  assert.equal(isNotesText("See my 3 notes.", phrase), true);
  assert.equal(notesText("See my 3 notes.", 2, phrase), "See my 2 notes.");
  assert.equal(notesText("See my note.", 2, phrase), "See my 2 notes.");
  assert.equal(isNotesText("", phrase), false);
});

test("every language's line can be recognized", () => {
  for (const [locale, { noter }] of Object.entries(resources)) {
    const own = (count: number) => (count === 1 ? noter.send.one : noter.send.many.replace("{{count}}", String(count)));
    for (const count of [1, 2, 12]) assert.equal(isNotesText(own(count), own), true, `${locale} ${count}`);
  }
});
