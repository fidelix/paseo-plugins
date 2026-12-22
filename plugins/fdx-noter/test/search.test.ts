import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { CHIP_URL } from "../shared/contracts.ts";
import { withoutPaseoMarkup } from "../shared/paragraphs.ts";

test("Paseo notification markup is not reply text", () => {
  assert.equal(withoutPaseoMarkup('<paseo-message kind="agent-message" id="1">hello</paseo-message>본문'), "본문");
  assert.equal(withoutPaseoMarkup('앞 <paseo-message kind="x" length="3"/> 뒤'), "앞  뒤");
});

test("search returns every picker item with CHIP_URL", async () => {
  // `server/search.ts` imports siblings without the `.ts` extension, as the plugin bundler expects.
  // Resolve those for this test only, so the real `search()` runs under `node --test`.
  registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (error) {
        if (!specifier.startsWith(".") || specifier.endsWith(".ts")) throw error;
        return nextResolve(`${specifier}.ts`, context);
      }
    },
  });
  const { search } = await import("../server/search.ts");
  const replies: Record<string, string[]> = {
    a1: ["First reply paragraph.\n\nSecond reply paragraph."],
    a2: ["Another chat's reply."],
  };
  const paseo = {
    agents: {
      list: async () => ({
        entries: Object.keys(replies).map((id) => ({ agent: { id, title: `Chat ${id}` } })),
      }),
      ref: (id: string) => ({
        timeline: {
          refetch: async () => ({
            entries: (replies[id] ?? []).map((text) => ({ item: { type: "assistant_message", text } })),
          }),
        },
      }),
    },
  };
  const context = { paseo } as unknown as Parameters<typeof search>[1];
  for (const query of ["", "reply"]) {
    const { items } = await search({ query }, context);
    assert.ok(items.length > 0, `items for "${query}"`);
    for (const item of items) assert.equal(item.url, CHIP_URL, item.id);
  }
});
