import { test } from "node:test";
import assert from "node:assert/strict";
import { BIND_WINDOW_MS, SENT_KEY, SentHistory, type Annotation, type KeyValueStorage } from "../client/store.ts";

function make(id: string, number: number, title: string, agentId = "a"): Annotation {
  return {
    id,
    owner: "h0",
    agentId,
    number,
    messageId: "reply",
    rowIndex: null,
    quote: `${title} and more`,
    code: null,
    comment: `comment ${id}`,
    anchor: { anchorText: title, prefix: "", suffix: "", startOffset: 0 },
    rangeText: title,
    title,
    createdAt: 1,
  };
}

function memory(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
  };
}

const titleOf = (item: Annotation) => item.title ?? item.rangeText;

test("binds a sent message's cards to the chips that just left the composer", () => {
  let now = 10_000;
  const sent = new SentHistory(null, titleOf, () => now);
  sent.record([make("x", 1, "first quote"), make("y", 2, "second quote")]);
  now += 300;
  const bound = sent.bind("a", "m1", [{ number: 1, title: "first quote" }, { number: 2, title: "second quote" }], now);
  assert.deepEqual(bound?.map((item) => item.id), ["x", "y"]);
  assert.deepEqual(sent.lookup("a", "m1").map((item) => item.comment), ["comment x", "comment y"]);
  assert.equal(sent.isBound("a", "m1"), true);
});

test("the same number in two turns goes to each turn's own chip", () => {
  let now = 10_000;
  const sent = new SentHistory(null, titleOf, () => now);
  sent.record([make("t1", 1, "same words")]);
  assert.ok(sent.bind("a", "turn1", [{ number: 1, title: "same words" }], now));
  now += 60_000;
  sent.record([make("t2", 1, "same words")]);
  const second = sent.bind("a", "turn2", [{ number: 1, title: "same words" }], now);
  assert.deepEqual(second?.map((item) => item.id), ["t2"], "an entry another message took is not reused");
  assert.deepEqual(sent.lookup("a", "turn1").map((item) => item.id), ["t1"], "the first turn keeps its binding");
});

test("a card must match number and title of the same agent", () => {
  const now = 10_000;
  const sent = new SentHistory(null, titleOf, () => now);
  sent.record([make("x", 1, "quote", "a"), make("o", 2, "other agent", "b")]);
  assert.equal(sent.bind("a", "m", [{ number: 1, title: "different title" }], now), null);
  assert.equal(sent.bind("a", "m", [{ number: 2, title: "quote" }], now), null);
  assert.equal(sent.bind("a", "m", [{ number: 2, title: "other agent" }], now), null, "another agent's chip");
  assert.equal(sent.bind("a", "m", [{ number: 1, title: "quote" }, { number: 3, title: "missing" }], now), null, "all cards or none");
  assert.equal(sent.isBound("a", "m"), false);
  assert.deepEqual(sent.bind("a", "m", [{ number: 1, title: "  quote " }], now)?.map((item) => item.id), ["x"], "spacing is ignored");
});

test("only chips that left close to the message's appearance bind; the closest wins", () => {
  let now = 10_000;
  const sent = new SentHistory(null, titleOf, () => now);
  sent.record([make("removed-with-x", 1, "quote")]);
  now += BIND_WINDOW_MS + 1_000;
  assert.equal(sent.bind("a", "late", [{ number: 1, title: "quote" }], now), null, "outside the window");
  sent.record([make("sent", 1, "quote")]);
  now += 200;
  assert.deepEqual(sent.bind("a", "m", [{ number: 1, title: "quote" }], now)?.map((item) => item.id), ["sent"]);
});

test("a message seen just before its chips were recorded still binds", () => {
  let now = 10_000;
  const sent = new SentHistory(null, titleOf, () => now);
  const seenAt = now;
  assert.equal(sent.bind("a", "m", [{ number: 1, title: "quote" }], seenAt), null, "not recorded yet");
  now += 150;
  sent.record([make("x", 1, "quote")]);
  assert.deepEqual(sent.bind("a", "m", [{ number: 1, title: "quote" }], seenAt)?.map((item) => item.id), ["x"]);
});

test("bindings and entries survive a reload through storage", () => {
  let now = 10_000;
  const storage = memory();
  const first = new SentHistory(storage, titleOf, () => now);
  first.record([{ ...make("x", 1, "quote"), preview: "quote\nnext line" }]);
  first.bind("a", "m", [{ number: 1, title: "quote" }], now);
  assert.ok(storage.data.get(SENT_KEY));
  now += 60 * 60_000;
  const reloaded = new SentHistory(storage, titleOf, () => now);
  assert.deepEqual(reloaded.lookup("a", "m").map((item) => item.id), ["x"]);
  assert.equal(reloaded.lookup("a", "m")[0]?.preview, "quote\nnext line", "the hover preview text survives too");
});

test("queued notes survive dispatch after 112 seconds, reload and identical later titles", () => {
  let now = 1_797_874_435_522;
  const storage = memory();
  const sent = new SentHistory(storage, titleOf, () => now);
  sent.record([make("first", 1, "same"), make("second", 2, "other"), make("foreign", 1, "same", "b")]);
  sent.bindQueued("a", "queued", ["first", "foreign", "second", "first"]);
  now += 112_000;
  sent.expire();
  const restored = new SentHistory(storage, titleOf, () => now);
  restored.record([make("later", 1, "same")]);
  assert.deepEqual(restored.lookup("a", "queued").map(item => item.id), ["first", "second"]);
  assert.equal(restored.bind("a", "direct", [{ number: 1, title: "same" }], now)?.[0]?.id, "later");
  assert.deepEqual(restored.lookup("b", "queued"), []);
});

test("withdrawn queue items can be restored and sent again without a stale binding", () => {
  const sent = new SentHistory(null, titleOf);
  const note = make("id", 1, "quote");
  sent.record([note]);
  sent.bindQueued("a", "previous", ["id"]);
  assert.equal(sent.reclaim("b", "id"), undefined);
  assert.deepEqual(sent.reclaim("a", "id"), note);
  assert.equal(sent.isBound("a", "previous"), false);
  sent.record([note]);
  sent.bindQueued("a", "next", ["id"]);
  assert.deepEqual(sent.lookup("a", "next"), [note]);
});

test("unbound chips expire within a minute, bound ones after seven days", () => {
  let now = 10_000;
  const storage = memory();
  const sent = new SentHistory(storage, titleOf, () => now);
  sent.record([make("x-removed", 1, "removed")]);
  sent.record([make("sent", 2, "sent")]);
  sent.bind("a", "m", [{ number: 2, title: "sent" }], now);
  now += 2 * 60_000;
  const later = new SentHistory(storage, titleOf, () => now);
  later.record([make("other", 3, "other")]);
  const stored = JSON.parse(storage.data.get(SENT_KEY)!);
  assert.deepEqual(Object.keys(stored.entries).sort(), ["other", "sent"], "the X-removed chip is gone");
  now += 7 * 24 * 60 * 60_000 + 1;
  const expired = new SentHistory(storage, titleOf, () => now);
  assert.deepEqual(expired.lookup("a", "m"), [], "past the TTL");
});

test("keeps at most 200 entries, newest first", () => {
  let now = 10_000;
  const storage = memory();
  const sent = new SentHistory(storage, titleOf, () => now);
  for (let index = 0; index < 205; index += 1) {
    now += 1;
    sent.record([make(`e${index}`, 1, `t${index}`)]);
  }
  const stored = JSON.parse(storage.data.get(SENT_KEY)!);
  const ids = Object.keys(stored.entries);
  assert.equal(ids.length, 200);
  assert.ok(!ids.includes("e0") && ids.includes("e204"));
});

test("ignores broken storage", () => {
  const storage = memory();
  storage.data.set(SENT_KEY, "{not json");
  const sent = new SentHistory(storage, titleOf, () => 1);
  assert.deepEqual(sent.lookup("a", "m"), []);
  storage.data.set(SENT_KEY, JSON.stringify({ entries: { x: { annotation: { id: "x" }, removedAt: 1 } }, bindings: { bad: 1 } }));
  assert.deepEqual(new SentHistory(storage, titleOf, () => 1).lookup("a", "m"), []);
});

test("compact cards bind duplicate titles independently of other sources", () => {
  const sent = new SentHistory(null, titleOf, () => 100);
  sent.record([make("x", 1, "same"), make("y", 2, "same")]);
  const cards = [{ number: 1, title: "Issue" }, { number: 1, title: "same · 인용 1" },
    { number: 2, title: "same · 인용 2" }];
  assert.deepEqual(sent.bind("a", "m", cards, 100, true)?.map(item => item.id), ["x", "y"]);
  assert.equal(sent.lookup("a", "m")[1]?.number, 2);
});

test("idle sync expires unbound entries on disk at 60 seconds without another record", () => {
  let now = 100;
  const storage = memory();
  const sent = new SentHistory(storage, titleOf, () => now);
  sent.record([make("x", 1, "quote")]);
  now += 59999;
  sent.expire();
  assert.ok(JSON.parse(storage.getItem(SENT_KEY)!).entries.x);
  now++;
  sent.expire();
  assert.deepEqual(JSON.parse(storage.getItem(SENT_KEY)!).entries, {});
  assert.equal(sent.bind("a", "m", [{ number: 1, title: "quote" }], 100), null);
});
