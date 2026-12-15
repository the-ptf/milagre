import { test } from "node:test";
import assert from "node:assert/strict";
import { createGlassesStandby } from "./glasses-standby.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const HOUR = 3_600_000;

function harness({ active = true, limitMs = HOUR as number | null } = {}) {
  const calls: string[] = [];
  let holdFails = false;
  let timer: { run: () => void; ms: number } | null = null;
  const standby = createGlassesStandby(
    {
      hold: async () => {
        if (holdFails) throw new Error("iOS refused");
        calls.push("hold");
      },
      release: async () => {
        calls.push("release");
      },
      setTimer: (run, ms) => (timer = { run, ms }),
      clearTimer: () => (timer = null),
    },
    { active, limitMs },
  );
  return {
    standby,
    calls,
    refuse: (value: boolean) => (holdFails = value),
    waiting: () => timer?.ms ?? null,
    expire: async () => {
      const due = timer;
      timer = null;
      due?.run();
      await settle();
    },
  };
}

test("the microphone is kept ready from the moment glasses mode starts, and the limit only counts in the background", async () => {
  const { standby, calls, waiting } = harness();
  await standby.start();
  assert.deepEqual(calls, ["hold"]);
  assert.equal(waiting(), null);
  standby.setActive(false);
  assert.equal(waiting(), HOUR);
  standby.setActive(true);
  assert.equal(waiting(), null);
});

test("leaving the screen makes the microphone ready again, since dictation may have ended it", async () => {
  const { standby, calls } = harness();
  await standby.start();
  standby.setActive(false);
  await settle();
  assert.deepEqual(calls, ["hold", "hold"]);
  standby.callStarted();
  standby.setActive(true);
  standby.setActive(false);
  await settle();
  assert.deepEqual(calls, ["hold", "hold"]);
});

test("after the limit in the background the microphone stops, and opening Milagre makes it ready again", async () => {
  const { standby, calls, expire } = harness();
  await standby.start();
  standby.setActive(false);
  assert.equal(standby.canListen, true);
  await expire();
  assert.deepEqual(calls, ["hold", "hold", "release"]);
  assert.equal(standby.canListen, false);
  standby.setActive(true);
  await settle();
  assert.deepEqual(calls, ["hold", "hold", "release", "hold"]);
  standby.setActive(false);
  assert.equal(standby.canListen, true);
});

test("a call holds the limit off, and hanging up puts the microphone back on the phone and starts it over", async () => {
  const { standby, calls, waiting } = harness();
  await standby.start();
  standby.setActive(false);
  await standby.callStarted();
  assert.equal(waiting(), null);
  await standby.callEnded();
  assert.deepEqual(calls, ["hold", "hold"]);
  assert.equal(waiting(), HOUR);
});

test("with no limit it stays ready until glasses mode is turned off", async () => {
  const { standby, waiting } = harness({ limitMs: null });
  await standby.start();
  standby.setActive(false);
  assert.equal(waiting(), null);
  standby.setLimit(HOUR);
  assert.equal(waiting(), HOUR);
  standby.stop();
  assert.equal(waiting(), null);
  assert.equal(standby.canListen, false);
});

test("a microphone iOS refuses in the background is asked for again when Milagre opens", async () => {
  const { standby, calls, refuse } = harness({ active: false });
  refuse(true);
  await standby.start();
  assert.equal(standby.canListen, false);
  refuse(false);
  standby.setActive(true);
  await settle();
  assert.deepEqual(calls, ["hold"]);
});
