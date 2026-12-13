const test = require("node:test");
const assert = require("node:assert/strict");
const { createCallTimings } = require("./call-timings.cjs");

test("a spoken lookup logs Angelo's steps apart from the router and the agent", () => {
  let clock = 0;
  const lines = [];
  const timings = createCallTimings({ now: () => clock, log: (line) => lines.push(line) });
  timings.begin("m1");
  clock = 300;
  timings.stamp("m1", "context");
  clock = 900;
  timings.stamp("m1", "first word");
  clock = 1200;
  timings.stamp("m1", "first sentence");
  timings.stamp("m1", "first word");
  clock = 2400;
  timings.routed("m1", "assist");
  timings.chat("m1", "/home#4");
  clock = 2600;
  timings.stamp("m1", "sent to Chat");
  timings.observe("/home#9", { type: "step-started" });
  timings.observe("/home#4", { type: "context-usage" });
  clock = 6100;
  timings.observe("/home#4", { type: "step-started" });
  clock = 14_000;
  timings.observe("/home#4", { type: "text-delta" });
  timings.answered("m1");
  timings.answered("m1");
  assert.deepEqual(lines, [
    "[voice-turn host] assist answered 14.0s after the message (context 0.3s, first word 0.9s, first sentence 1.2s, routed 2.4s, sent to Chat 2.6s, agent started 6.1s)",
  ]);
});

test("a message that isn't on a call logs nothing", () => {
  const lines = [];
  const timings = createCallTimings({ now: () => 0, log: (line) => lines.push(line) });
  timings.stamp("m2", "context");
  timings.answered("m2");
  assert.deepEqual(lines, []);
});
