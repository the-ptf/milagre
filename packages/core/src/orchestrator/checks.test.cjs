const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setup, until } = require("./service-test-helpers.cjs");
const { withDoneWhen } = require("./checks.cjs");

const CHECKS = [
  { kind: "rule", text: "npm test -- --only done-rows", expect: "exits 0" },
  { kind: "look", text: "A Done row from Santo reads Santo", expect: "a screenshot" },
];

const ROUTED = {
  intent: "task",
  project: "/p/rdfood",
  role: "build",
  title: "Name the computer on Done rows",
  reason: "Mentions Done rows",
  confidence: 0.9,
  reply: "On it.",
  summary: "Done rows from another computer name it.",
  assumptions: [],
  checks: CHECKS,
  prompt: "Put the computer's name on Done rows from other computers.",
  question: null,
};

const briefChecks = (store) => store.read().messages.find((message) => message.kind === "brief").brief.checks;

test("the router's checks reach the brief, and the agent gets them as the prompt's last section when it starts", async (t) => {
  const { orchestrator, store, calls } = setup(t, { reply: ROUTED });
  const task = await orchestrator.send("done rows should say which computer");
  await until(() => store.task(task.id)?.state === "waiting");
  assert.deepEqual(briefChecks(store), CHECKS);
  assert.equal(store.task(task.id).prompt, ROUTED.prompt, "the prompt waits unchanged while checks can still change");
  await orchestrator.startNow(task.id);
  const sent = calls.sent[0].body;
  assert.ok(sent.startsWith(`${ROUTED.prompt}\n\nDone when every check below holds.`));
  assert.match(sent, /- Rule: `npm test -- --only done-rows` \(exits 0\)\n- Look: A Done row from Santo reads Santo \(a screenshot\)$/);
});

test("the owner edits a waiting task's checks on the task and its card, gets the full wait again, and can't once it started", async (t) => {
  let clock = 1000;
  const { orchestrator, store, calls } = setup(t, { reply: ROUTED, now: () => clock });
  const task = await orchestrator.send("done rows should say which computer");
  await until(() => store.task(task.id)?.state === "waiting");
  clock = 8000;
  const kept = [CHECKS[1], { kind: "look", text: "Rows from this computer look as before", expect: "" }];
  await orchestrator.setChecks(task.id, [...kept, kept[0]]);
  assert.deepEqual(store.task(task.id).checks, kept);
  assert.deepEqual(briefChecks(store), kept);
  assert.equal(store.task(task.id).startAt, 8000 + 10_000);
  await orchestrator.setChecks(task.id, []);
  await orchestrator.startNow(task.id);
  assert.equal(calls.sent[0].body, ROUTED.prompt, "no checks, no section");
  assert.throws(() => orchestrator.setChecks(task.id, CHECKS), /before the task starts/);
});

test("a restarted start replaces the section instead of repeating it", () => {
  const once = withDoneWhen("Fix it.", CHECKS);
  assert.equal(withDoneWhen(once, CHECKS), once);
  assert.equal(withDoneWhen(once, []), "Fix it.");
});
