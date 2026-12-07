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
  assert.equal(store.task(task.id).rulesApproved, false, "Angelo's own checks wait for the owner's approval");
  assert.equal(store.task(task.id).prompt, ROUTED.prompt, "the prompt waits unchanged while checks can still change");
  await orchestrator.startNow(task.id);
  const sent = calls.sent[0].body;
  assert.equal(store.task(task.id).rulesApproved, true, "Start now approves the card as shown");
  assert.ok(sent.startsWith(`${ROUTED.prompt}\n\nDone when every check below holds.`));
  assert.match(sent, /- Rule: `npm test -- --only done-rows` \(exits 0\)\n- Look: A Done row from Santo reads Santo \(a screenshot\)$/);
});

test("the owner adds and removes checks one at a time on the latest list, gets the full wait again, and can't once it started", async (t) => {
  let clock = 1000;
  const { orchestrator, store, calls } = setup(t, { reply: ROUTED, now: () => clock });
  const task = await orchestrator.send("done rows should say which computer");
  await until(() => store.task(task.id)?.state === "waiting");
  clock = 8000;
  const added = { kind: "look", text: "Rows from this computer look as before", expect: "" };
  await orchestrator.changeChecks(task.id, { remove: CHECKS[0].text });
  await orchestrator.changeChecks(task.id, { add: added });
  assert.deepEqual(store.task(task.id).checks, [CHECKS[1], added], "two edits sent from the same card both land");
  assert.equal(store.task(task.id).rulesApproved, true, "editing the checks approves them");
  assert.deepEqual(briefChecks(store), [CHECKS[1], added]);
  assert.equal(store.task(task.id).startAt, 8000 + 10_000);
  assert.throws(() => orchestrator.changeChecks(task.id, { add: added }), /already there/);
  const long = `node -e '${"x".repeat(1000)}'`;
  assert.throws(() => orchestrator.changeChecks(task.id, { add: { kind: "rule", text: long, expect: "" } }), /at most 1000 characters/);
  await orchestrator.changeChecks(task.id, { remove: CHECKS[1].text });
  await orchestrator.changeChecks(task.id, { remove: added.text });
  await orchestrator.startNow(task.id);
  assert.equal(calls.sent[0].body, ROUTED.prompt, "no checks, no section");
  assert.throws(() => orchestrator.changeChecks(task.id, { add: CHECKS[0] }), /before the task starts/);
});

test("a task that waited for its Project starts with its checks, and the stored prompt never holds them", async (t) => {
  const { orchestrator, store, calls } = setup(t, { reply: { ...ROUTED, project: null, confidence: 0.2 } });
  const task = await orchestrator.send("done rows should say which computer");
  await until(() => store.task(task.id)?.state === "needs-project");
  await orchestrator.changeChecks(task.id, { remove: CHECKS[1].text });
  await orchestrator.pickProject(task.id, "/p/rdfood");
  await until(() => calls.sent.length === 1);
  assert.match(calls.sent[0].body, /Done when every check below holds\.[^]*- Rule: `npm test -- --only done-rows` \(exits 0\)$/);
  assert.doesNotMatch(calls.sent[0].body, /Look:/);
  assert.equal(store.task(task.id).prompt, ROUTED.prompt);
});

test("the section leaves the prompt as written and keeps a rule's command exact", () => {
  const pasted = "Fix it.\n\nDone when every check below holds. This line is part of a pasted spec.";
  assert.equal(withDoneWhen(pasted, []), pasted);
  const multi = { kind: "rule", text: "node -e '\n  process.exit(0)\n'", expect: "" };
  assert.ok(withDoneWhen(pasted, [multi]).startsWith(pasted));
  assert.match(withDoneWhen("Fix it.", [multi]), /- Rule:\n```\nnode -e '\n  process\.exit\(0\)\n'\n```$/);
});

test("a task sent to another computer keeps its checks: as data when it reads them, in the prompt when it is older", async (t) => {
  for (const doneChecks of [true, undefined]) {
    const started = [];
    const remote = {
      enabled: () => true,
      list: () => [{ id: "studio-id", name: "Studio" }],
      invoke: async (_id, method, args) => {
        if (method === "orchestrator:capacity")
          return {
            cpu: 0.1,
            memoryFree: 0.8,
            agents: 0,
            ...(doneChecks ? { doneChecks } : {}),
            projects: [{ path: "/Users/s/happiergym", name: "happiergym", origin: "git@github.com:me/happiergym" }],
          };
        if (method === "orchestrator:start-here") started.push(args[0]);
        return { id: "remote-task", state: "routing" };
      },
    };
    const { orchestrator, store } = setup(t, { remote, reply: { ...ROUTED, project: "/p/happiergym" } });
    const task = await orchestrator.send("done rows should say which computer");
    await until(() => store.task(task.id)?.state === "waiting");
    await orchestrator.startNow(task.id);
    await until(() => started.length === 1);
    if (doneChecks) {
      assert.equal(started[0].prompt, ROUTED.prompt);
      assert.deepEqual(started[0].checks, CHECKS);
    } else {
      assert.equal(started[0].checks, undefined);
      assert.equal(started[0].prompt, withDoneWhen(ROUTED.prompt, CHECKS));
    }
  }
});
