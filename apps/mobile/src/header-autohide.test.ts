import assert from "node:assert/strict";
import test from "node:test";
import { SHOWN, nextAutoHide, type AutoHide } from "./header-autohide.ts";

const MIDDLE = 2000;

function scroll(state: AutoHide, from: number, steps: number[], { user = true, end = 10_000 } = {}) {
  let offset = from;
  for (const step of steps) {
    const previous = offset;
    offset += step;
    state = nextAutoHide(state, { offset, previous, distance: end - offset, user });
  }
  return state;
}

test("scrolling down hides the header only after 24 pt of travel", () => {
  assert.equal(scroll(SHOWN, MIDDLE, [10, 10]).hidden, false);
  assert.equal(scroll(SHOWN, MIDDLE, [10, 10, 10]).hidden, true);
});

test("scrolling back up shows it again after 12 pt, wherever the transcript is", () => {
  const hidden = scroll(SHOWN, MIDDLE, [40]);
  assert.equal(scroll(hidden, MIDDLE + 40, [-6, -6]).hidden, true);
  assert.equal(scroll(hidden, MIDDLE + 40, [-6, -7]).hidden, false);
});

test("a turn of direction starts the count again", () => {
  assert.equal(scroll(SHOWN, MIDDLE, [20, -5, 20]).hidden, false);
});

test("the header is always shown near the top and at the very end", () => {
  const hidden = scroll(SHOWN, MIDDLE, [40]);
  assert.deepEqual(scroll(hidden, 30, [-25]), SHOWN);
  assert.deepEqual(scroll(hidden, MIDDLE, [10], { end: MIDDLE + 15 }), SHOWN);
});

test("scrolls the app drives, such as following a streaming reply, leave it as it is", () => {
  assert.equal(scroll(SHOWN, MIDDLE, [40, 40], { user: false }).hidden, false);
  const hidden = scroll(SHOWN, MIDDLE, [40]);
  assert.equal(scroll(hidden, MIDDLE + 40, [-40], { user: false }).hidden, true);
});
