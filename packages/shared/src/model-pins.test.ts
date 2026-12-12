import assert from "node:assert/strict";
import test from "node:test";
import { effortPick, parseModelPins, pickerEffort, pickerEfforts, pinnedFirst, toggleModelPin } from "./model-pins.ts";

const opus = { efforts: ["low", "medium", "high", "xhigh", "max"], ultracode: true, fastMode: true };
const gpt = { efforts: ["low", "medium", "high"], ultracode: false, fastMode: true };

test("saved pins keep only provider:id strings, once each", () => {
  assert.deepEqual(parseModelPins(["claude:opus", 3, "claude:opus", "nope", "codex:gpt"]), ["claude:opus", "codex:gpt"]);
  assert.deepEqual(parseModelPins({}), []);
});

test("starring adds a model at the end and starring it again removes it", () => {
  const once = toggleModelPin([], { provider: "claude", id: "opus" });
  assert.deepEqual(once, ["claude:opus"]);
  assert.deepEqual(toggleModelPin(once, { provider: "claude", id: "opus" }), []);
});

test("starred models come first in the order they were starred", () => {
  const rows = [
    { provider: "claude" as const, id: "a" },
    { provider: "claude" as const, id: "b" },
    { provider: "claude" as const, id: "c" },
  ];
  const { pinned, rest } = pinnedFirst(rows, ["claude:c", "codex:x", "claude:a"]);
  assert.deepEqual(
    pinned.map((row) => row.id),
    ["c", "a"],
  );
  assert.deepEqual(
    rest.map((row) => row.id),
    ["b"],
  );
});

test("Ultra is the last level on a model with Ultracode and only there", () => {
  assert.deepEqual(pickerEfforts(opus), ["low", "medium", "high", "xhigh", "max", "ultra"]);
  assert.deepEqual(pickerEfforts(gpt), ["low", "medium", "high"]);
});

test("Ultracode shows as Ultra and picking Ultra turns it on at the highest effort", () => {
  assert.equal(pickerEffort(opus, "high", true), "ultra");
  assert.equal(pickerEffort(opus, "high", false), "high");
  assert.equal(pickerEffort(gpt, "max", true), "high");
  assert.deepEqual(effortPick(opus, "ultra"), { effort: "max", ultracode: true });
  assert.deepEqual(effortPick(opus, "medium"), { effort: "medium", ultracode: false });
});
