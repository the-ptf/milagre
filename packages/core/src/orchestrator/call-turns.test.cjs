const assert = require("node:assert/strict");
const test = require("node:test");
const { setup, until } = require("./service-test-helpers.cjs");

const BRIEFED = {
  intent: "task",
  project: "/p/rdfood",
  role: "build",
  title: "Dark mode switch in Settings",
  reason: "Mentions bankline settings",
  confidence: 0.9,
  reply: "On it.",
  summary: "Add a theme option to Settings.",
  assumptions: [],
  prompt: "In rdfood, add a theme setting to SettingsScreen.tsx.",
  question: null,
};

test("on a call, speech after a pause waits for the first half's route and joins the task it set up", async (t) => {
  let clock = 1000;
  const { orchestrator, store, ports } = setup(t, { now: () => clock });
  const requests = [];
  let release = () => {};
  const held = new Promise((resolve) => {
    release = resolve;
  });
  let firstId = null;
  ports.routerCall = () => async (request) => {
    requests.push(request.prompt);
    if (requests.length === 1) {
      await held;
      return JSON.stringify(BRIEFED);
    }
    clock += 2000;
    return JSON.stringify({ ...BRIEFED, intent: "followup", task: firstId, reply: "Added.", prompt: null, summary: null });
  };
  firstId = (await orchestrator.send("dark mode on bankline settings", { call: "call-1" })).id;
  await orchestrator.send("and on the onboarding too", { call: "call-1" });
  await until(() => requests.length === 1);
  for (let index = 0; index < 20; index += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 1, "the second half isn't routed before the first is decided");

  release();
  await until(() => store.task(firstId)?.state === "waiting");
  await until(() => store.read().messages.at(-1)?.text?.startsWith("Added that to"));
  assert.match(requests[1], new RegExp(`${firstId} \\| Dark mode switch in Settings \\| about to start, not started yet`));
  assert.equal(store.read().tasks.length, 1, "no second task");
  assert.match(store.task(firstId).prompt, /SettingsScreen\.tsx\.\n\nand on the onboarding too$/);
  const delay = store.read().settings.startDelaySeconds * 1000;
  assert.equal(store.task(firstId).startAt, 3000 + delay, "the wait before it starts begins again from the added words");
});

test("typed messages are still routed side by side", async (t) => {
  const { orchestrator, ports } = setup(t);
  let routing = 0;
  let release = () => {};
  const held = new Promise((resolve) => {
    release = resolve;
  });
  ports.routerCall = () => async () => {
    routing += 1;
    await held;
    return JSON.stringify({ ...BRIEFED, intent: "chat", reply: "Sure.", prompt: null, summary: null });
  };
  await orchestrator.send("what is running");
  await orchestrator.send("and what needs me");
  await until(() => routing === 2);
  release();
});

test("on a call, stopping a question still being decided lets the next one route at once and drops the first's reply", async (t) => {
  const { orchestrator, store, ports } = setup(t);
  const requests = [];
  let release = () => {};
  const held = new Promise((resolve) => {
    release = resolve;
  });
  ports.routerCall = () => async (request) => {
    requests.push(request.prompt);
    if (requests.length === 1) {
      await held;
      return JSON.stringify({ intent: "chat", reply: "PR 12 is still in review." });
    }
    return JSON.stringify({ intent: "chat", reply: "Two tasks are running." });
  };
  const first = await orchestrator.send("how is PR 12 doing?", { call: "call-1" });
  const asked = store.read().messages.find((message) => message.role === "user" && message.taskId === first.id);
  await orchestrator.send("what tasks are running?", { call: "call-1" });
  await until(() => requests.length === 1);

  assert.equal(await orchestrator.stopMessage(asked.id), true);
  assert.equal(store.read().messages.find((message) => message.id === asked.id).pending, false);
  await until(() => store.read().messages.some((message) => message.text === "Two tasks are running."));
  assert.equal(requests.length, 2, "the new question didn't wait for the stopped one's route");

  release();
  await until(() => store.task(first.id) === null);
  for (let index = 0; index < 20; index += 1) await new Promise((resolve) => setImmediate(resolve));
  const texts = store.read().messages.map((message) => message.text);
  assert.equal(texts.includes("PR 12 is still in review."), false, "the stopped question's late reply never lands");
  assert.equal(store.read().messages.find((message) => message.answers === asked.id)?.text, "Stopped");
  assert.equal(await orchestrator.stopMessage(asked.id), false, "nothing is left to stop");
});

test("on a call, words sent before the continuation hold ended start nothing until it passes, and a stop in it starts nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { orchestrator, store, ports } = setup(t);
  let routed = 0;
  ports.routerCall = () => async () => {
    routed += 1;
    return JSON.stringify(BRIEFED);
  };
  const tick = () => new Promise((resolve) => setImmediate(resolve));

  const dropped = await orchestrator.send("dark mode on bankline", { call: "call-1", holdMs: 450 });
  const asked = store.read().messages.find((message) => message.role === "user" && message.taskId === dropped.id);
  await until(() => routed === 1);
  for (let index = 0; index < 20; index += 1) await tick();
  assert.equal(
    store.read().messages.some((message) => message.text === "On it."),
    false,
    "nothing lands during the hold",
  );
  assert.equal(await orchestrator.stopMessage(asked.id), true);
  t.mock.timers.tick(1050);
  await until(() => store.task(dropped.id) === null);
  assert.equal(
    store.read().messages.some((message) => message.text === "On it."),
    false,
  );

  const kept = await orchestrator.send("dark mode on bankline settings", { call: "call-1", holdMs: 450 });
  await until(() => routed === 2);
  for (let index = 0; index < 20; index += 1) await tick();
  assert.equal(store.task(kept.id).state === "waiting", false);
  t.mock.timers.tick(1050);
  await until(() => store.task(kept.id)?.state === "waiting");
});
