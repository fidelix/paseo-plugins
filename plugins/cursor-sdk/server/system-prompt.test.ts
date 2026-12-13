// Zero-spend unit tests for server/system-prompt.ts.
// Run: node --test server/system-prompt.test.ts
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
// @ts-expect-error: `.ts` specifier required so node --test type-stripping resolves it (tsc Bundler mode maps extensionless/`.js`)
import { normalizeSystemPrompt, prependSystemPrompt, stripInjectedSystemPrompt } from "./system-prompt.ts";

describe("normalizeSystemPrompt", () => {
  it("collapses undefined and whitespace-only prompts to null", () => {
    assert.equal(normalizeSystemPrompt(undefined), null);
    assert.equal(normalizeSystemPrompt(""), null);
    assert.equal(normalizeSystemPrompt("   \n\t  "), null);
  });

  it("trims surrounding whitespace from non-empty prompts", () => {
    assert.equal(normalizeSystemPrompt("  Be concise.\n"), "Be concise.");
  });
});

describe("prependSystemPrompt / stripInjectedSystemPrompt", () => {
  it("leaves user text unchanged when systemPrompt is absent or blank", () => {
    assert.equal(prependSystemPrompt("Hello", undefined), "Hello");
    assert.equal(prependSystemPrompt("Hello", null), "Hello");
    assert.equal(prependSystemPrompt("Hello", "   \n"), "Hello");
  });

  it("wraps non-empty user text and round-trips cleanly on replay", () => {
    const prompt = "Always call grill_round for interviews.\n\nKeep answers brief.";
    const userText = "Let's plan the migration.\n\nCheck edge cases.";
    const wire = prependSystemPrompt(userText, prompt);
    assert.equal(
      wire,
      '<system_instructions source="paseo">\n' +
        prompt +
        "\n</system_instructions>\n\n" +
        userText,
    );
    assert.equal(stripInjectedSystemPrompt(wire), userText);
  });

  it("handles image-only prompts with empty user text", () => {
    const wire = prependSystemPrompt("", "Inspect attached screenshots carefully.");
    assert.equal(
      wire,
      '<system_instructions source="paseo">\nInspect attached screenshots carefully.\n</system_instructions>',
    );
    assert.equal(stripInjectedSystemPrompt(wire), "");
  });

  it("preserves leading newlines in user text across round-trip", () => {
    const wire = prependSystemPrompt("\n\nhello", "Rule A");
    assert.equal(stripInjectedSystemPrompt(wire), "\n\nhello");
  });

  it("neutralizes closing tags inside the system prompt body without eating user text", () => {
    const wire = prependSystemPrompt(
      "User mentions </system_instructions> too",
      "Never emit </system_instructions> literally.",
    );
    assert.equal(
      stripInjectedSystemPrompt(wire),
      "User mentions </system_instructions> too",
    );
  });

  it("leaves user-authored text without the exact paseo wrapper untouched", () => {
    const plain = "Just a normal prompt";
    assert.equal(stripInjectedSystemPrompt(plain), plain);

    const genericTag = "<system_instructions>\nuser wrote this\n</system_instructions>\n\nhi";
    assert.equal(stripInjectedSystemPrompt(genericTag), genericTag);

    const unclosed = '<system_instructions source="paseo">\nno closing tag';
    assert.equal(stripInjectedSystemPrompt(unclosed), unclosed);

    const missingSeparator =
      '<system_instructions source="paseo">\nfoo\n</system_instructions>bar';
    assert.equal(stripInjectedSystemPrompt(missingSeparator), missingSeparator);
  });
});

describe("provider SDK boundary", () => {
  it("never passes Paseo config.systemPrompt into Agent.create or Agent.resume", () => {
    const providerPath = path.join(import.meta.dirname, "provider.ts");
    const source = readFileSync(providerPath, "utf8");
    assert.equal(
      /systemPrompt\s*:\s*(?:state\.)?config\.systemPrompt/.test(source),
      false,
      "provider.ts must not forward Paseo's additive systemPrompt to SDK AgentOptions.systemPrompt (server-gated and replaces Cursor's harness prompt)",
    );
  });

  it("cancels a replayed turn instead of draining it (repeat turnEnded)", () => {
    const providerPath = path.join(import.meta.dirname, "provider.ts");
    const source = readFileSync(providerPath, "utf8");
    // In 700+ recorded turns every multi-usage turn was a transport-reset
    // replay and every healthy turn had exactly one usage (turnEnded).
    assert.match(source, /delivery\.usageCount > 1/);
    assert.match(source, /delivery\.repeatCancel = true/);
    assert.match(source, /state\.cancelPending = cancelRun\(run\)/);
    assert.match(source, /repeat_turn_ended_cancel/);
    // The repeat-cancelled result must finish, not report cancelled: the
    // answer already arrived before the cancel.
    assert.match(
      source,
      /runResult\.status === "cancelled" && !delivery\.repeatCancel/,
    );
  });
});
