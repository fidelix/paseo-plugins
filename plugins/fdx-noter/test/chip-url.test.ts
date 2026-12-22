import { test } from "node:test";
import assert from "node:assert/strict";
import { PluginAttachmentItemSchema } from "@getpaseo/plugin";
import { annotationItemSchema, CHIP_URL } from "../shared/contracts.ts";

// Schemes Paseo 0.20.0+ refuses to open (`classifyLink` → "blocked-scheme"). `about:` is one of them.
const HARD_BLOCKED = new Set(["javascript:", "vbscript:", "data:", "blob:", "about:", "file:"]);

const item = {
  id: "a1",
  identifier: "1",
  title: "quoted passage",
  url: CHIP_URL,
  text: "[Note 1]\n> quoted passage",
  resourceType: "annotation",
};

test("CHIP_URL passes this plugin's item schema and the SDK attachment schema", () => {
  assert.equal(annotationItemSchema.safeParse(item).success, true);
  assert.equal(PluginAttachmentItemSchema.safeParse(item).success, true);
});

test("CHIP_URL is not HTTP(S), so Paseo 0.18.2-0.19.x ignore it", () => {
  const protocol = new URL(CHIP_URL).protocol;
  assert.notEqual(protocol, "http:");
  assert.notEqual(protocol, "https:");
});

test("CHIP_URL uses a scheme Paseo 0.20.0+ block instead of asking to open", () => {
  const protocol = new URL(CHIP_URL).protocol;
  assert.equal(protocol, "about:");
  assert.ok(HARD_BLOCKED.has(protocol));
  assert.ok(!CHIP_URL.startsWith("paseo-annotate:"));
});
