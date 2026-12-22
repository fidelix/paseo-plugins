import { test } from "node:test";
import assert from "node:assert/strict";
import { coveredAt, isTransparent, paintsNothing, probePoint, type PaintStyle } from "../client/occlusion-plan.ts";

const BOUNDS = { left: 100, top: 50, right: 500, bottom: 400 };

test("probePoint tests the badge centre, kept 1px inside the scroller", () => {
  assert.deepEqual(probePoint(200, 100, 18, BOUNDS), { x: 209, y: 109 });
  assert.deepEqual(probePoint(495, 395, 18, BOUNDS), { x: 499, y: 399 });
  assert.deepEqual(probePoint(80, 40, 18, BOUNDS), { x: 101, y: 51 });
});

/**
 * A fake page: `app-root` (opaque) holds the chat's `scroller`, which holds
 * transparent message boxes; popovers, backdrops and the lightbox sit outside
 * the chat. Transparent entries are the ones `passThrough` lets by.
 */
function page() {
  const own = new Set(["badge-overlay", "comment-card", "preview", "toast"]);
  const chat = new Set(["scroller", "transparent-scroller", "text", "transparent-list-item-in-chat", "transparent-chat-div"]);
  const ancestors = new Set(["opaque-app-root-ancestor", "body", "html"]);
  const transparent = new Set([
    "transparent-scroller",
    "transparent-list-item-in-chat",
    "transparent-chat-div",
    "transparent-popover-backdrop",
    "transparent-backdrop",
    "backdrop",
  ]);
  const passThroughCalls: string[] = [];
  return {
    passThroughCalls,
    tests: {
      own: (element: string) => own.has(element),
      inChat: (element: string) => chat.has(element),
      behindChat: (element: string) => ancestors.has(element),
      passThrough: (element: string) => {
        passThroughCalls.push(element);
        return transparent.has(element);
      },
    },
  };
}

test("coveredAt: reaching the chat or what it sits on means not covered", () => {
  const { tests } = page();
  assert.equal(coveredAt(["badge-overlay", "text", "scroller"], tests), false);
  assert.equal(coveredAt(["badge-overlay", "popover", "text", "scroller"], tests), true);
  assert.equal(coveredAt(["badge-overlay", "backdrop", "text"], tests), false);
  assert.equal(coveredAt(["comment-card", "preview", "toast", "lightbox", "text"], tests), true);
  assert.equal(coveredAt(["badge-overlay", "body", "html"], tests), false);
  assert.equal(coveredAt([], tests), false);
  assert.equal(coveredAt(["badge-overlay"], tests), false);
});

test("coveredAt regression: a badge in the blank space at a line's end stays", () => {
  const { tests } = page();
  // Past a `<strong>` or `<code>` in a list item, or after a short heading, the
  // point hits only transparent chat boxes and then the opaque app root.
  assert.equal(
    coveredAt(["badge-overlay", "transparent-list-item-in-chat", "transparent-scroller", "opaque-app-root-ancestor"], tests),
    false,
  );
  assert.equal(
    coveredAt(["badge-overlay", "transparent-popover-backdrop", "transparent-chat-div", "opaque-app-root-ancestor"], tests),
    false,
  );
});

test("coveredAt regression: a painted popover or the lightbox still hides the badge", () => {
  const { tests } = page();
  assert.equal(
    coveredAt(["badge-overlay", "painted-popover", "transparent-backdrop", "transparent-chat-div", "opaque-app-root-ancestor"], tests),
    true,
  );
  assert.equal(coveredAt(["lightbox-backdrop-dimmer", "badge-overlay", "transparent-chat-div", "opaque-app-root-ancestor"], tests), true);
});

test("coveredAt never asks the chat or its ancestors whether they paint", () => {
  const { tests, passThroughCalls } = page();
  coveredAt(["badge-overlay", "transparent-list-item-in-chat", "transparent-scroller", "opaque-app-root-ancestor"], tests);
  coveredAt(["badge-overlay", "body", "html"], tests);
  assert.deepEqual(passThroughCalls, []);
});

const clear: PaintStyle = {
  backgroundColor: "rgba(0, 0, 0, 0)",
  backgroundImage: "none",
  backdropFilter: "none",
  boxShadow: "none",
  opacity: "1",
  borderTopWidth: "0px",
  borderRightWidth: "0px",
  borderBottomWidth: "0px",
  borderLeftWidth: "0px",
};

test("paintsNothing passes a transparent backdrop, not a panel", () => {
  assert.equal(paintsNothing(clear, false, false), true);
  assert.equal(paintsNothing({ ...clear, backgroundColor: "rgb(255, 255, 255)" }, false, false), false);
  assert.equal(paintsNothing({ ...clear, backgroundColor: "rgba(0, 0, 0, 0.4)" }, false, false), false);
  assert.equal(paintsNothing({ ...clear, backdropFilter: "blur(8px)" }, false, false), false);
  assert.equal(paintsNothing({ ...clear, boxShadow: "rgba(0, 0, 0, 0.2) 0px 4px 12px 0px" }, false, false), false);
  assert.equal(paintsNothing({ ...clear, backgroundImage: "linear-gradient(red, blue)" }, false, false), false);
  assert.equal(paintsNothing({ ...clear, borderLeftWidth: "1px" }, false, false), false);
  assert.equal(paintsNothing({ ...clear, backdropFilter: undefined }, false, false), true);
});

test("paintsNothing: own text and replaced elements paint, opacity 0 never does", () => {
  assert.equal(paintsNothing(clear, true, false), false);
  assert.equal(paintsNothing(clear, false, true), false);
  assert.equal(paintsNothing({ ...clear, backgroundColor: "rgb(0, 0, 0)", opacity: "0" }, true, true), true);
});

test("isTransparent reads computed color forms", () => {
  for (const color of ["transparent", "rgba(0, 0, 0, 0)", "rgba(255,255,255,0)", "rgb(0 0 0 / 0)", "rgb(0 0 0 / 0%)", ""]) {
    assert.equal(isTransparent(color), true, color);
  }
  for (const color of ["rgb(0, 0, 0)", "rgba(0, 0, 0, 0.01)", "rgb(0 0 0 / 50%)", "#000", "white"]) {
    assert.equal(isTransparent(color), false, color);
  }
});
