const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { startingStatus } = require("@milagre/shared/orchestrator-thread");
const { createLocalMcpHost } = require("../local-mcp-host.cjs");
const { createLocalMcpRegistry } = require("../local-mcp-registry.cjs");
const { managementToolGroups } = require("../local-mcp-tools.cjs");
const { orchestratorMcpMethods } = require("./mcp.cjs");
const { createOrchestratorStore } = require("./store.cjs");
const { setup, until } = require("./service-test-helpers.cjs");

function folder(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "handoff-access-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A Chat in `gym` (Ask mode) hands Angelo a task that its router places in `food`, through the real host and tool registry. */
function handoff(t, { routeTo = "food", decide = () => "allow", startDelaySeconds = 0, caller = true } = {}) {
  const gym = folder(t);
  const food = folder(t);
  const callerChat = `${gym}#2`;
  const cards = [];
  const granted = [];
  const host = createLocalMcpHost({
    projects: async () => [
      { id: gym, path: gym, name: "gym" },
      { id: food, path: food, name: "food" },
    ],
    readProject: async (root) => ({ state: { worktrees: { 1: { id: 1, path: root, name: "main" } }, sessions: { 2: { id: 2, worktree_id: 1 } } } }),
    scopeStates: { loaded: () => null },
    permissionMode: (chatId, fallback) => (chatId === callerChat ? "ask" : fallback),
    chats: { runs: {}, turnSettings: () => ({}) },
    approve: async (chatId, request) => {
      cards.push({ chatId, ...request });
      return decide(request);
    },
  });
  const angelo = setup(t, {
    reply: { intent: "task", project: routeTo === "food" ? food : gym, role: "build", title: "Fix the menu", reason: "Names it", confidence: 0.9 },
    extraPorts: {
      projects: async () => [
        { path: gym, name: "gym" },
        { path: food, name: "food" },
      ],
    },
  });
  angelo.orchestrator.saveSettings({ permissionMode: "full", startDelaySeconds });
  Object.assign(host, orchestratorMcpMethods({ send: angelo.orchestrator.send, callerMode: host.callerMode, requestScope: host.requestProjectScope }));
  const scope = { projectPaths: [gym], capabilities: ["read", "create"] };
  const registry = createLocalMcpRegistry({ connection: () => ({ revision: 1, grants: { projects: scope } }) });
  for (const group of managementToolGroups({ host, grantChatProject: (chatId, projectPath) => granted.push([chatId, projectPath]) }))
    registry.registerToolGroup(group);
  const tool = registry.toolsFor(caller ? `agent:${callerChat}` : "outside").find((entry) => entry.name === "orchestrator_send");
  const send = async (args) => JSON.parse(await tool.run({ prompt: "Fix the food menu", execution: true, ...args }));
  return { ...angelo, gym, food, callerChat, cards, granted, send };
}

test("an out-of-scope handoff asks the Chat that sent it, then starts the task there once", async (t) => {
  const steps = [];
  const run = handoff(t, {
    decide: () => {
      steps.push(startingStatus(run.store.read().tasks[0]));
      return "allow";
    },
  });
  const task = await run.send({ requestId: "menu-1" });
  assert.equal(task.state, "started");
  assert.equal(task.projectPath, run.food);
  assert.equal(run.cards.length, 1);
  assert.equal(run.cards[0].chatId, run.callerChat);
  assert.match(run.cards[0].title, /Let Angelo start this task in "food"/);
  assert.deepEqual(steps, ["Waiting for approval in the Chat that sent it…"]);
  assert.equal(run.calls.sent.length, 1);
  assert.equal(run.calls.sent[0].projectPath, run.food);
  assert.equal(run.calls.sent[0].permissionMode, "ask");
  assert.deepEqual(run.store.task(task.id).executionGrant.projectPaths, [run.gym, run.food]);
  assert.deepEqual(run.granted, []);
});

test("a declined handoff tells the Chat that sent it the task did not start, and Angelo's thread says why", async (t) => {
  const run = handoff(t, { decide: () => "deny" });
  await assert.rejects(run.send({}), /The task did not start: The Chat that sent it can't reach food: The user declined access/);
  const [task] = run.store.read().tasks;
  assert.equal(task.state, "failed");
  assert.equal(run.calls.emptyChats.length, 0);
  assert.equal(run.calls.sent.length, 0);
  assert.ok(run.store.read().messages.some((message) => message.kind === "failed" && message.taskId === task.id && /declined/.test(message.text)));
});

test("a card closed by the end of the calling turn reports the task did not start", async (t) => {
  const run = handoff(t, { decide: () => "cancelled" });
  await assert.rejects(run.send({}), /did not start: .*closed before the user answered/);
  assert.equal(run.calls.sent.length, 0);
});

test("an outside client's out-of-scope handoff fails closed with no card", async (t) => {
  const run = handoff(t, { caller: false });
  await assert.rejects(run.send({}), /did not start: Project is outside the originating MCP grant/);
  assert.equal(run.cards.length, 0);
  assert.equal(run.calls.emptyChats.length, 0);
});

test("an in-scope handoff starts without a card", async (t) => {
  const run = handoff(t, { routeTo: "gym" });
  const task = await run.send({ requestId: "gym-1" });
  assert.equal(task.state, "started");
  assert.equal(run.cards.length, 0);
  assert.equal(run.calls.sent.length, 1);
});

test("approval before the wait-before-start window is not asked again when the task starts", async (t) => {
  const run = handoff(t, { startDelaySeconds: 30 });
  const task = await run.send({});
  assert.equal(task.state, "waiting");
  assert.equal(run.cards.length, 1);
  await run.orchestrator.startNow(task.id);
  assert.equal(run.store.task(task.id).state, "started");
  assert.equal(run.cards.length, 1);
  assert.equal(run.calls.sent.length, 1);
});

test("a retry with the same requestId after a decline asks again and starts the same task once", async (t) => {
  let answer = "deny";
  const run = handoff(t, { decide: () => answer });
  await assert.rejects(run.send({ requestId: "menu-1" }), /did not start/);
  answer = "allow";
  const task = await run.send({ requestId: "menu-1" });
  assert.equal(run.store.read().tasks.length, 1);
  assert.equal(task.id, run.store.read().tasks[0].id);
  assert.equal(task.state, "started");
  assert.equal(run.cards.length, 2);
  const again = await run.send({ requestId: "menu-1" });
  assert.equal(again.id, task.id);
  assert.equal(run.cards.length, 2);
  assert.equal(run.calls.sent.length, 1);
  await run.send({ requestId: "menu-2" });
  assert.equal(run.store.read().tasks.length, 2);
});

test("simultaneous retries of one request share one card and one start", async (t) => {
  let allow;
  const decided = new Promise((resolve) => (allow = resolve));
  const run = handoff(t, { decide: () => decided });
  const first = run.send({ requestId: "menu-1" });
  const second = run.send({ requestId: "menu-1" });
  await until(() => run.cards.length === 1);
  allow("allow");
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.id, b.id);
  assert.equal(run.store.read().tasks.length, 1);
  assert.equal(run.cards.length, 1);
  assert.equal(run.calls.sent.length, 1);
});

test("the handoff key and access step survive storage", async (t) => {
  const run = handoff(t, { startDelaySeconds: 30 });
  const task = await run.send({ requestId: "menu-1" });
  const reloaded = createOrchestratorStore({ file: path.join(run.dir, "orchestrator.json") }).task(task.id);
  assert.match(reloaded.handoff, /^[0-9a-f]{64}$/);
  run.store.updateTask(task.id, () => ({ state: "routing", step: "access" }));
  assert.equal(createOrchestratorStore({ file: path.join(run.dir, "orchestrator.json") }).task(task.id).step, "access");
});

test("a handoff from a Chat without execution still runs in that Chat's mode and Projects, not Angelo's", async (t) => {
  const run = handoff(t, { routeTo: "gym" });
  const task = await run.send({ execution: undefined });
  await until(() => run.calls.sent.length === 1);
  assert.equal(run.calls.sent[0].permissionMode, "ask");
  assert.deepEqual(run.store.task(task.id).executionGrant, { projectPaths: [run.gym], permissionMode: "ask" });

  const outside = handoff(t, { decide: () => "deny" });
  await outside.send({ execution: undefined });
  await until(() => outside.store.read().tasks[0]?.state === "failed");
  assert.equal(outside.cards.length, 1);
  assert.match(outside.cards[0].title, /Let Angelo start this task in "food"/);
  assert.equal(outside.calls.sent.length, 0);
});
