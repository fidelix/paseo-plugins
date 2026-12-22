import { test } from "node:test";
import assert from "node:assert/strict";
import { AnnotationCache, AnnotationStore, CACHE_KEY, type Annotation, type KeyValueStorage } from "../client/store.ts";

let clock = 1_000;
function make(id: string, agentId = "a", number = 1, owner = "h0"): Annotation {
  clock += 1;
  return {
    id,
    owner,
    agentId,
    number,
    messageId: "m",
    rowIndex: null,
    quote: id,
    code: null,
    comment: "",
    anchor: { anchorText: id, prefix: "", suffix: "", startOffset: 0 },
    rangeText: id,
    createdAt: clock,
  };
}

test("numbers grow while chips remain and restart when none are left", () => {
  const store = new AnnotationStore();
  assert.equal(store.nextNumber("a"), 1);
  store.add(make("x", "a", 1));
  store.add(make("y", "a", 2));
  store.remove("x");
  assert.equal(store.nextNumber("a"), 3, "removing one chip keeps the count going");
  store.remove("y");
  assert.equal(store.nextNumber("a"), 1, "no chips left: back to 1");
  assert.equal(store.nextNumber("b"), 1, "agents count separately");
});

test("reconcile removes chips the composer no longer has", () => {
  const store = new AnnotationStore();
  store.add(make("x", "a", 1));
  store.add(make("y", "a", 2));
  store.add(make("z", "b", 1));
  const removed = store.reconcile("h0", "a", [{ id: "y" }], () => undefined);
  assert.deepEqual(removed.map((item) => item.id), ["x"]);
  assert.deepEqual(store.list().map((item) => item.id), ["y", "z"]);
  assert.equal(store.nextNumber("a"), 3);
});

test("reconcile after sending clears the agent and restarts numbering", () => {
  const store = new AnnotationStore();
  store.add(make("x", "a", 1));
  store.reconcile("h0", "a", [], () => undefined);
  assert.equal(store.size, 0);
  assert.equal(store.nextNumber("a"), 1);
});

test("reconcile ignores another host's chips", () => {
  const store = new AnnotationStore();
  store.add(make("x", "a", 1, "h1"));
  store.reconcile("h0", "a", [], () => undefined);
  assert.equal(store.size, 1);
});

test("reconcile restores cached annotations after a reload", () => {
  const store = new AnnotationStore();
  const cached = make("x", "a", 4, "old-owner");
  store.reconcile("h0", "a", [{ id: "x" }, { id: "picker-chip" }], (id) => (id === "x" ? cached : undefined));
  assert.equal(store.get("x")?.owner, "h0");
  assert.equal(store.size, 1, "unknown chips stay out of the store");
  assert.equal(store.nextNumber("a"), 5);
});

test("listeners hear changes only when something changed", () => {
  const store = new AnnotationStore();
  let calls = 0;
  store.subscribe(() => (calls += 1));
  store.reconcile("h0", "a", [], () => undefined);
  assert.equal(calls, 0);
  store.add(make("x"));
  assert.equal(calls, 1);
});

test("update changes comment while preserving number, owner, and createdAt", () => {
  const store = new AnnotationStore();
  const original = make("x", "a", 2, "h1");
  store.add(original);
  let calls = 0;
  store.subscribe(() => (calls += 1));
  const updated = store.update("x", { comment: "edited" });
  assert.equal(calls, 1);
  assert.equal(updated?.comment, "edited");
  assert.equal(updated?.number, original.number);
  assert.equal(updated?.owner, original.owner);
  assert.equal(updated?.createdAt, original.createdAt);
  assert.equal(store.get("x")?.comment, "edited");
  assert.equal(store.update("missing", { comment: "ignored" }), undefined);
  assert.equal(calls, 1);
  const removed = store.reconcile("h1", "a", [{ id: "x" }], () => undefined);
  assert.deepEqual(removed, []);
  assert.equal(store.get("x")?.comment, "edited");
});

class MemoryStorage implements KeyValueStorage {
  data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
}

test("cache keeps, deletes and expires entries", () => {
  const storage = new MemoryStorage();
  let now = 10_000;
  const cache = new AnnotationCache(storage, () => now);
  const item = { ...make("x"), createdAt: now };
  cache.put(item);
  assert.equal(cache.get("x")?.quote, "x");
  assert.deepEqual(cache.agentIds(), ["a"]);
  now += 8 * 24 * 60 * 60_000;
  assert.equal(cache.get("x"), undefined, "older than seven days");
  now = 10_000;
  cache.delete(["x"]);
  assert.equal(cache.get("x"), undefined);
});

test("cache survives broken storage", () => {
  const storage = new MemoryStorage();
  storage.setItem(CACHE_KEY, "{not json");
  assert.equal(new AnnotationCache(storage).get("x"), undefined);
  const throwing: KeyValueStorage = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("full");
    },
  };
  const cache = new AnnotationCache(throwing, () => clock);
  assert.doesNotThrow(() => cache.put(make("x")));
  assert.equal(cache.get("x")?.id, "x", "kept in memory for this session");
  const memoryOnly = new AnnotationCache(null, () => clock);
  assert.equal(memoryOnly.get("x"), undefined);
  memoryOnly.put(make("y"));
  assert.equal(memoryOnly.get("y")?.id, "y");
});

test("dropping an owner resets that agent's numbering", () => {
  const store = new AnnotationStore();
  store.add(make("x", "a", 3, "h1"));
  store.dropOwner("h1");
  assert.equal(store.nextNumber("a"), 1);
});

test("cache reads storage once and writes through", () => {
  const storage = new MemoryStorage();
  let reads = 0;
  const counting: KeyValueStorage = {
    getItem: (key) => {
      reads += 1;
      return storage.getItem(key);
    },
    setItem: (key, value) => storage.setItem(key, value),
  };
  const cache = new AnnotationCache(counting, () => clock);
  cache.put(make("x"));
  cache.get("x");
  cache.agentIds();
  cache.get("y");
  assert.equal(reads, 1);
  assert.ok(storage.getItem(CACHE_KEY)?.includes('"x"'));
});

test("cache drops entries with a broken shape", () => {
  const storage = new MemoryStorage();
  const good = make("good");
  const bad = { ...make("bad"), anchor: { anchorText: "", prefix: "", suffix: "", startOffset: 0 } };
  const wrongId = { ...make("w"), id: "other" };
  storage.setItem(CACHE_KEY, JSON.stringify({ good, bad, w: wrongId, junk: { id: "junk" } }));
  const cache = new AnnotationCache(storage, () => clock);
  assert.ok(cache.get("good"));
  assert.equal(cache.get("bad"), undefined);
  assert.equal(cache.get("w"), undefined);
  assert.equal(cache.get("junk"), undefined);
});

test("cache overwrite persists edited comment across reload", () => {
  const storage = new MemoryStorage();
  const cache = new AnnotationCache(storage, () => clock);
  const original = { ...make("x"), comment: "before", createdAt: clock };
  cache.put(original);
  cache.put({ ...original, comment: "after" });
  const reloaded = new AnnotationCache(storage, () => clock);
  assert.equal(reloaded.get("x")?.comment, "after");
});

test("cache stays backward-compatible with legacy entries missing context and preserves valid context", () => {
  const storage = new MemoryStorage();
  const legacy = { ...make("legacy"), createdAt: clock };
  const withContext: Annotation = {
    ...make("ctx"),
    createdAt: clock,
    context: { section: "Findings > Finding 1", before: "앞 문장", after: "뒤 문장", match: { index: 1, total: 3 } },
  };
  const brokenContext = {
    ...make("broken"),
    createdAt: clock,
    context: { section: null, before: "", after: "", match: { index: 3, total: 2 } },
  };
  storage.setItem(CACHE_KEY, JSON.stringify({ legacy, ctx: withContext, broken: brokenContext }));
  const cache = new AnnotationCache(storage, () => clock);
  assert.equal(cache.get("legacy")?.context, null);
  assert.deepEqual(cache.get("ctx")?.context, withContext.context);
  assert.equal(cache.get("broken"), undefined);

  const store = new AnnotationStore();
  store.add(withContext);
  const edited = store.update("ctx", { comment: "수정됨" });
  assert.deepEqual(edited?.context, withContext.context);
});

test("cache keeps the comment card preview and restores older entries without it", () => {
  const storage = new MemoryStorage();
  const withPreview: Annotation = {
    ...make("multi"),
    createdAt: clock,
    rangeText: "제목첫 항목둘째 항목",
    preview: "제목\n\n첫 항목\n둘째 항목",
  };
  const legacy = { ...make("legacy"), createdAt: clock };
  assert.equal("preview" in legacy, false);
  const brokenPreview = { ...make("broken"), createdAt: clock, preview: 42 };
  storage.setItem(CACHE_KEY, JSON.stringify({ legacy, broken: brokenPreview }));
  const cache = new AnnotationCache(storage, () => clock);
  cache.put(withPreview);

  const reloaded = new AnnotationCache(storage, () => clock);
  assert.equal(reloaded.get("multi")?.preview, "제목\n\n첫 항목\n둘째 항목");
  assert.equal(reloaded.get("multi")?.rangeText, "제목첫 항목둘째 항목");
  assert.equal(reloaded.get("legacy")?.quote, "legacy");
  assert.equal(reloaded.get("legacy")?.preview, undefined);
  assert.equal(reloaded.get("broken"), undefined);
});
