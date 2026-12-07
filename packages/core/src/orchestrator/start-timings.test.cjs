const test = require("node:test");
const assert = require("node:assert/strict");
const { createStartTimings } = require("./start-timings.cjs");

test("a task's start logs each phase once its agent first does something", () => {
  let clock = 0;
  const lines = [];
  const timings = createStartTimings({ now: () => clock, log: (line) => lines.push(line) });
  timings.begin("t1");
  clock = 400;
  timings.enter("t1", "router");
  clock = 12_400;
  timings.enter("t1", "worktree");
  clock = 13_000;
  timings.started("t1", "/p#3");
  timings.observe("/p#3", { type: "context-usage" });
  timings.observe("/p#9", { type: "step-started" });
  assert.deepEqual(lines, []);
  clock = 15_500;
  timings.observe("/p#3", { type: "step-started" });
  timings.observe("/p#3", { type: "text-delta" });
  assert.deepEqual(lines, ["[orchestrator] task t1 started 15.5s after its message (context 0.4s, router 12.0s, worktree 0.6s, first event 2.5s)"]);
});

test("a start that fails or goes to another computer logs what it got through", () => {
  let clock = 0;
  const lines = [];
  const timings = createStartTimings({ now: () => clock, log: (line) => lines.push(line) });
  timings.begin("a");
  timings.begin("b");
  clock = 3000;
  timings.enter("b", "computers");
  timings.failed("a");
  clock = 4000;
  timings.elsewhere("b", "Studio");
  timings.failed("never-began");
  assert.deepEqual(lines, [
    "[orchestrator] task a failed to start 3.0s after its message (context 3.0s)",
    "[orchestrator] task b went to Studio 4.0s after its message (context 3.0s, computers 1.0s)",
  ]);
});
