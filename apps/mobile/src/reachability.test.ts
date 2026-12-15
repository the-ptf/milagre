import { test } from "node:test";
import assert from "node:assert/strict";
import { doubtedReach, probeReach } from "./reachability.ts";

const failing = (answers: boolean[]) => async () => {
  if (!answers.shift()) throw new Error("Connection lost");
};
const still = { departures: () => 0, foreground: () => true, sleep: async () => {} };

test("a computer is offline only after every try failed with the app in front", async () => {
  assert.equal(await probeReach(failing([true]), still), "online");
  assert.equal(await probeReach(failing([false, true]), still), "online", "one slow answer right after waking is not offline");
  assert.equal(await probeReach(failing([false, false]), still), "offline");
});

test("a try cut off by the app leaving the foreground leaves the computer unknown, not offline", async () => {
  let departures = 0;
  const leaving = async () => {
    departures++;
    throw new Error("Connection lost");
  };
  assert.equal(await probeReach(leaving, { ...still, departures: () => departures }), "checking");
  assert.equal(await probeReach(failing([false, false]), { ...still, foreground: () => false }), "checking");
});

test("an old offline is shown as checking while it is asked again; online stays", () => {
  assert.equal(doubtedReach("offline"), "checking");
  assert.equal(doubtedReach(undefined), "checking");
  assert.equal(doubtedReach("online"), "online");
});
