const test = require("node:test");
const assert = require("node:assert/strict");
const { createCallTimings } = require("./call-timings.cjs");

test("a spoken lookup logs Angelo's steps apart from the router and the agent", async () => {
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
  const ports = timings.sending({ chatKey: (project, session) => `${project}#${session}`, send: async () => ((clock = 2600), { sessionId: 4 }) });
  await ports.send({ clientMessageId: "m1", projectPath: "/home", sessionId: 4 });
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

test("a lookup queued behind another counts from when it was said and starts when the first is answered", async () => {
  let clock = 1000;
  const lines = [];
  const timings = createCallTimings({ now: () => clock, log: (line) => lines.push(line) });
  const ports = timings.sending({ chatKey: (project, session) => `${project}#${session}`, send: async () => ({}) });
  timings.begin("a");
  await ports.send({ clientMessageId: "a", projectPath: "/home", sessionId: 4 });
  clock = 1500;
  timings.observe("/home#4", { type: "step-started" });
  clock = 3000;
  timings.begin("b", 2000);
  await ports.send({ clientMessageId: "b", projectPath: "/home", sessionId: 4 });
  clock = 4000;
  timings.observe("/home#4", { type: "text-delta" });
  timings.answered("a");
  clock = 5000;
  timings.observe("/home#4", { type: "step-started" });
  clock = 7000;
  timings.answered("b");
  assert.deepEqual(lines, [
    "[voice-turn host] reply answered 3.0s after the message (sent to Chat 0.0s, agent started 0.5s)",
    "[voice-turn host] reply answered 5.0s after the message (sent to Chat 1.0s, agent started 3.0s)",
  ]);
});
