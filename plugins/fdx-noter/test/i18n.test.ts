import { test } from "node:test";
import assert from "node:assert/strict";
import { resources } from "../client/i18n-resources.ts";

type Tree = { readonly [key: string]: string | Tree };

function leaves(tree: Tree, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of leaves(value, path)) out.set(k, v);
  }
  return out;
}

const placeholders = (text: string) => [...text.matchAll(/\{\{\s*([\w-]+)/g)].map((match) => match[1]).sort();

test("ships the nine Paseo app languages", () => {
  assert.deepEqual(Object.keys(resources).sort(), ["ar", "en", "es", "fr", "ja", "ko", "pt-BR", "ru", "zh-CN"]);
});

test("every language has the English keys, non-empty, with the same placeholders", () => {
  const english = leaves(resources.en);
  for (const [locale, tree] of Object.entries(resources)) {
    const local = leaves(tree as Tree);
    assert.deepEqual([...local.keys()].sort(), [...english.keys()].sort(), `${locale} keys`);
    for (const [key, value] of local) {
      assert.ok(value.trim(), `${locale}.${key} is empty`);
      assert.deepEqual(placeholders(value), placeholders(english.get(key)!), `${locale}.${key} placeholders`);
    }
  }
});

test("UI text avoids the middle dot and em dash", () => {
  for (const [locale, tree] of Object.entries(resources)) {
    for (const [key, value] of leaves(tree as Tree)) assert.ok(!/[·—]/.test(value), `${locale}.${key}`);
  }
});

test("the SDK accepts the resources", async () => {
  const { defineTranslations } = await import("@getpaseo/plugin/client");
  const messages = defineTranslations({ resources });
  assert.ok(messages.message("source.title"));
});

test("the delete notice names the annotation number in every language", () => {
  for (const [locale, tree] of Object.entries(resources)) {
    assert.match(leaves(tree as Tree).get("toast.deleted")!, /\{\{number\}\}/, locale);
  }
});

test("the SDK fills in the deleted annotation number in every language", async () => {
  const { defineTranslations } = await import("@getpaseo/plugin/client");
  const { PluginTranslationRuntime } = await import("@getpaseo/plugin/client/host");
  const messages = defineTranslations({ resources });
  for (const locale of Object.keys(resources)) {
    const runtime = new PluginTranslationRuntime({ getLocale: () => locale, subscribe: () => () => {} });
    const text = runtime.t(messages, "toast.deleted", { number: 7 });
    assert.match(text, /7/, locale);
    assert.doesNotMatch(text, /\{\{/, locale);
    runtime.dispose();
  }
  const korean = new PluginTranslationRuntime({ getLocale: () => "ko", subscribe: () => () => {} });
  assert.equal(korean.t(messages, "toast.deleted", { number: 3 }), "인용 3번을 지웠습니다");
  korean.dispose();
});

test("the list and shortcuts are available in all nine languages", () => {
  for (const tree of Object.values(resources)) {
    for (const key of ["list.jump", "list.close", "list.cancel", "quote.comment", "quote.quick"]) {
      assert.ok(leaves(tree).get(key)?.trim(), key);
    }
  }
});

test("picker deletion has a separate, unnumbered message in every locale", () => {
  for (const tree of Object.values(resources)) {
    assert.doesNotMatch(tree.toast.deletedItem, /¶|\{\{/);
  }
  assert.equal(resources.ko.toast.deletedItem, "인용을 지웠습니다");
});
