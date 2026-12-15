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

const BOARD = {
  chats: [{ title: "Fix login", project: "rdfood", status: "working" }],
  pullRequests: { total: 1, items: [{ repo: "me/rdfood", title: "Dark mode", status: "PR #4 open, checks failing" }] },
};
const ACK = "I'll have a build agent add dark mode to rdfood's settings and tell you in the chat when it's done.";
const spokenTo = (store, text) => store.read().messages.find((message) => message.role === "user" && message.text === text);

test("on a call, the fast model answers a board question at once from the real board and the router never runs", async (t) => {
  const { orchestrator, store, ports } = setup(t);
  let routed = 0;
  const asked = [];
  ports.routerCall = () => async () => {
    routed += 1;
    return JSON.stringify(BRIEFED);
  };
  ports.board = async () => BOARD;
  ports.triageCall = () => async (request) => {
    asked.push(request.prompt);
    return JSON.stringify({ action: "answer", reply: "One PR is open, and its checks are failing.", confidence: 0.9 });
  };
  const task = await orchestrator.send("how many PRs are open?", { call: "call-1" });
  await until(() => store.read().messages.some((message) => message.role === "bot"));
  const said = spokenTo(store, "how many PRs are open?");
  const reply = store.read().messages.find((message) => message.answers === said.id);
  assert.equal(reply.text, "One PR is open, and its checks are failing.");
  assert.equal(said.pending, false);
  assert.equal(store.task(task.id), null, "no task is left behind");
  assert.match(asked[0], /me\/rdfood \| Dark mode \| PR #4 open, checks failing/);
  assert.match(asked[0], /Fix login \| rdfood \| working/);
  for (let index = 0; index < 20; index += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(routed, 0);
});

test("on a call, a bigger ask is acknowledged at once with what will happen, then routed as before into the chat", async (t) => {
  const { orchestrator, store, ports } = setup(t);
  const routerRequests = [];
  ports.board = async () => BOARD;
  ports.triageCall = () => async () => JSON.stringify({ action: "handoff", reply: ACK, confidence: 0.3 });
  ports.routerCall = () => async (request) => {
    routerRequests.push(request);
    return JSON.stringify(BRIEFED);
  };
  const task = await orchestrator.send("add dark mode to rdfood settings", { call: "call-1" });
  await until(() => store.task(task.id)?.state === "waiting");
  const said = spokenTo(store, "add dark mode to rdfood settings");
  const answers = store.read().messages.filter((message) => message.answers === said.id);
  assert.deepEqual(
    answers.map((message) => message.text),
    [ACK, "On it."],
    "the call hears the acknowledgement first; the router's reply lands in the chat after it",
  );
  assert.equal(routerRequests[0].onText, undefined, "the router's reply is no longer spoken as it is written");
  assert.match(routerRequests[0].prompt, /On the call you already told the developer: "I'll have a build agent add dark mode/);
});

test("a realtime call's handoff keeps the line it already said as the first reply, with no fast model, then routes as before", async (t) => {
  const { orchestrator, store, ports } = setup(t);
  let triaged = 0;
  const routerRequests = [];
  ports.board = async () => BOARD;
  ports.triageCall = () => async () => {
    triaged += 1;
    return JSON.stringify({ action: "answer", reply: "Nothing to do.", confidence: 1 });
  };
  ports.routerCall = () => async (request) => {
    routerRequests.push(request);
    return JSON.stringify(BRIEFED);
  };
  const task = await orchestrator.send("add dark mode to rdfood settings", { call: "call-1", promised: ACK });
  await until(() => store.task(task.id)?.state === "waiting");
  const said = spokenTo(store, "add dark mode to rdfood settings");
  assert.deepEqual(
    store
      .read()
      .messages.filter((message) => message.answers === said.id)
      .map((message) => message.text),
    [ACK, "On it."],
  );
  assert.equal(triaged, 0);
  assert.equal(said.replyDraft, null, "nothing is drafted for Kokoro to speak");
  assert.match(routerRequests[0].prompt, /On the call you already told the developer: "I'll have a build agent add dark mode/);
});

test("a realtime turn the model answered itself lands in the call's row: what was heard and what it said", (t) => {
  const { orchestrator, store } = setup(t);
  orchestrator.recordCallTurn("call-1", " How many PRs are open? ", "Two are open.");
  orchestrator.recordCallTurn("call-1", "", "dropped without words");
  const [asked, answered] = store.read().messages;
  assert.equal(store.read().messages.length, 2);
  assert.deepEqual([asked.role, asked.text, asked.call, asked.pending], ["user", "How many PRs are open?", "call-1", false]);
  assert.deepEqual([answered.role, answered.text, answered.answers], ["bot", "Two are open.", asked.id]);
});

test("on a call, the fast model unsure, or a typed message, keeps today's path", async (t) => {
  const { orchestrator, store, ports } = setup(t);
  let triaged = 0;
  ports.triageCall = () => async () => {
    triaged += 1;
    return JSON.stringify({ action: "answer", reply: "Maybe two?", confidence: 0.3 });
  };
  ports.routerCall = () => async (request) => {
    request.onText?.('{"intent":"chat","reply":"Two tasks are running.');
    return JSON.stringify({ intent: "chat", reply: "Two tasks are running." });
  };
  await orchestrator.send("what is running?", { call: "call-1" });
  await until(() => store.read().messages.some((message) => message.text === "Two tasks are running."));
  assert.equal(triaged, 1);
  assert.equal(
    store.read().messages.some((message) => message.text === "Maybe two?"),
    false,
  );

  await orchestrator.send("what is running now?");
  await until(() => store.read().messages.filter((message) => message.text === "Two tasks are running.").length === 2);
  assert.equal(triaged, 1, "typed messages never go to the fast model");
});

test("on a call, an acknowledgement waits out the continuation hold, and a stop in it leaves nothing behind", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { orchestrator, store, ports } = setup(t);
  let routed = 0;
  ports.triageCall = () => async () => JSON.stringify({ action: "handoff", reply: ACK, confidence: 0.3 });
  ports.routerCall = () => async () => {
    routed += 1;
    return JSON.stringify(BRIEFED);
  };
  const task = await orchestrator.send("add dark mode to rdfood", { call: "call-1", holdMs: 450 });
  const said = spokenTo(store, "add dark mode to rdfood");
  await until(() => spokenTo(store, "add dark mode to rdfood").replyDraft === ACK);
  assert.equal(
    store.read().messages.some((message) => message.answers === said.id),
    false,
    "nothing lands during the hold; the call speaks the draft once the hold passes",
  );
  assert.equal(await orchestrator.stopMessage(said.id), true);
  t.mock.timers.tick(1050);
  await until(() => store.task(task.id) === null);
  assert.deepEqual(
    store
      .read()
      .messages.filter((message) => message.answers === said.id)
      .map((message) => message.text),
    ["Stopped"],
  );
  assert.equal(routed, 0);
});

function lookupPorts(t, extra = {}) {
  const sent = [];
  const notified = [];
  const { orchestrator, store, ports } = setup(t, {
    extraPorts: {
      routerCall: () => async () => JSON.stringify({ intent: "assist", reply: "Checking your Linear workspace." }),
      chatsHome: async () => "/home/chats",
      chatExists: async () => false,
      send: async (request) => sent.push(request),
      replyAfter: async () => ({ outcome: "completed", text: "Three open issues are yours, RDP-3214 is urgent." }),
      notify: (message) => notified.push(message),
      ...extra,
    },
  });
  return { orchestrator, store, ports, sent, notified };
}

test("on a call, a lookup handed off is reported back later as a new reply to the question, and the owner is notified", async (t) => {
  const { orchestrator, store, ports, sent, notified } = lookupPorts(t);
  const handoff = "I'll check your Linear workspace and tell you in the chat.";
  ports.triageCall = () => async () => JSON.stringify({ action: "handoff", reply: handoff, confidence: 0.3 });
  await orchestrator.send("check my linear for open issues", { call: "call-1", permissionMode: "auto" });
  await until(() => sent.length === 1);
  const said = spokenTo(store, "check my linear for open issues");
  assert.equal(sent[0].clientMessageId, said.id);
  assert.deepEqual(
    store
      .read()
      .messages.filter((message) => message.answers === said.id)
      .map((message) => message.text),
    [handoff],
    "the call heard the handoff while the lookup runs",
  );
  orchestrator.observe("/home/chats#7", { type: "turn-completed" });
  await until(() => store.read().messages.filter((message) => message.answers === said.id).length === 2);
  const [first, result] = store.read().messages.filter((message) => message.answers === said.id);
  assert.equal(first.report, undefined);
  assert.equal(result.text, "Three open issues are yours, RDP-3214 is urgent.");
  assert.equal(result.report, true, "the result lands as its own reply, shown outside the call's row and spoken on the call");
  assert.equal(spokenTo(store, "check my linear for open issues").pending, false);
  assert.deepEqual(
    notified.map((message) => message.id),
    [result.id],
  );
});

test("a typed question looked up in Angelo's Chat gets the result as its reply, and the owner is notified", async (t) => {
  const { orchestrator, store, sent, notified } = lookupPorts(t);
  await orchestrator.send("check my linear for open issues", { permissionMode: "auto" });
  await until(() => sent.length === 1);
  const said = spokenTo(store, "check my linear for open issues");
  assert.equal(said.pending, true, "the working line shows until the result is in");
  orchestrator.observe("/home/chats#7", { type: "turn-completed" });
  await until(() => store.read().messages.some((message) => message.answers === said.id));
  const replies = store.read().messages.filter((message) => message.answers === said.id);
  assert.deepEqual(
    replies.map((message) => [message.text, message.report]),
    [["Three open issues are yours, RDP-3214 is urgent.", undefined]],
  );
  assert.deepEqual(
    notified.map((message) => message.id),
    [replies[0].id],
  );
});
