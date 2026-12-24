import assert from "node:assert/strict";
import test from "node:test";
import { createDesignStills } from "./design-stills.ts";

test("designs without a still picture run two at a time, and a turn that ends lets the next one start", () => {
  const stills = createDesignStills();
  const started: string[] = [];
  const [endA, , endC] = ["a", "b", "c", "d"].map((key) => stills.takeTurn(key, () => started.push(key)));
  assert.deepEqual(started, ["a", "b"]);
  endC!();
  endA!();
  assert.deepEqual(started, ["a", "b", "d"], "a design that left before its turn is skipped");
});

test("the oldest still pictures are dropped past the limit", () => {
  const stills = createDesignStills(2);
  let changes = 0;
  const stop = stills.subscribe(() => changes++);
  stills.keep("a", "<p>a</p>");
  stills.keep("b", null);
  stills.keep("c", "<p>c</p>");
  stop();
  stills.keep("c", "<p>c2</p>");
  assert.equal(stills.get("a"), undefined);
  assert.equal(stills.get("b"), null);
  assert.equal(stills.get("c"), "<p>c2</p>");
  assert.equal(changes, 3);
});
