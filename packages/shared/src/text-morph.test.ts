import assert from "node:assert/strict";
import test from "node:test";
import { morphKeys, morphMatches } from "./text-morph.ts";

test("a longer label keeps the letters it shares with the old one, ignoring case", () => {
  assert.deepEqual(morphMatches("High", "Extra high"), [-1, -1, -1, -1, -1, -1, 0, 1, 2, 3]);
  assert.deepEqual(morphMatches("Extra high", "Max"), [-1, 4, -1]);
  assert.deepEqual(morphMatches("", "Low"), [-1, -1, -1]);
});

test("kept letters keep their keys and new letters take fresh ones", () => {
  const first = morphKeys({ text: "", keys: [] }, "High", 0);
  assert.deepEqual(first, { keys: [0, 1, 2, 3], seed: 4 });
  const second = morphKeys({ text: "High", keys: first.keys }, "Extra high", first.seed);
  assert.deepEqual(second.keys.slice(6), [0, 1, 2, 3]);
  assert.equal(new Set(second.keys).size, 10);
});
