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
