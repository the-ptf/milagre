const assert = require("node:assert/strict");
const test = require("node:test");
const { watchStart } = require("./start-watch.cjs");
const { waitUntil } = require("./test-helpers.cjs");

test("an agent that starts in time shows nothing", async () => {
  const events = [];
  assert.equal(await watchStart(Promise.resolve("ready"), { emit: (event) => events.push(event), name: "Codex", resuming: true }), "ready");
  assert.deepEqual(events, []);
});

test("a slow start shows what it waits for and how it ended", async () => {
  const events = [];
  const started = Promise.withResolvers();
  const watching = watchStart(started.promise, { emit: (event) => events.push(event), name: "Kiro", resuming: false, slowMs: 1 });
  await waitUntil(() => events.length === 1);
  assert.deepEqual([events[0].type, events[0].step.kind, events[0].step.title], ["step-started", "other", "Waiting for Kiro to start"]);
  started.resolve("ready");
  assert.equal(await watching, "ready");
  assert.deepEqual([events[1].type, events[1].id, events[1].status, events[1].title], ["step-completed", events[0].step.id, "done", "Started Kiro"]);
});

test("a start past the limit fails with a notice, and its own failure after that is ignored", async () => {
  const events = [];
  const started = Promise.withResolvers();
  const watching = watchStart(started.promise, { emit: (event) => events.push(event), name: "Codex", resuming: true, slowMs: 1, limitMs: 30 });
  await assert.rejects(watching, (error) => error.startTimedOut && error.notice && error.message.startsWith("Codex didn't load this conversation within "));
  started.reject(new Error("Codex exited."));
  assert.deepEqual(
    events.map((event) => event.type),
    ["step-started", "step-completed"],
  );
  assert.equal(events[1].status, "failed");
});

test("the step's time counts the whole wait, not only the part on screen", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1000 });
  const events = [];
  const started = Promise.withResolvers();
  const watching = watchStart(started.promise, { emit: (event) => events.push(event), name: "Codex", resuming: true, slowMs: 40 });
  t.mock.timers.tick(39);
  assert.equal(events.length, 0);
  t.mock.timers.tick(1);
  assert.equal(events.length, 1);
  t.mock.timers.tick(15);
  started.resolve();
  await watching;
  assert.equal(events[0].step.startedAt, 1000);
  assert.equal(events[1].durationMs, 55);
});
