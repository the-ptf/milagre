const assert = require("node:assert/strict");
const test = require("node:test");
const { angeloNotice, claudeSignedIn, isTaskChat, signedInAccountUsage, withTaskChat } = require("./orchestrator-wiring.cjs");
const { createAccounts } = require("../orchestrator/limits.cjs");
const { isHiddenTaskChat, isListedChat } = require("@milagre/shared/chats");
const { applyStatePatch, diffState } = require("@milagre/shared/state-patch");

test("only the executing computer's current writable Chat can receive a redirected task reply", () => {
  const task = { id: "task", projectPath: "/p", sessionId: 9, state: "started" };
  const session = { id: 9, orchestrator: { taskId: "task" } };
  const matches = (current, chat = session) => isTaskChat({ task: (id) => (current?.id === id ? current : null) }, "/p", chat, "task");
  assert.equal(matches(task), true);
  assert.equal(matches({ ...task, state: "failed" }), true);
  assert.equal(matches(null), false);
  for (const change of [
    { state: "routing" },
    { sessionId: 4 },
    { id: "other" },
    { projectPath: "/other" },
    { remoteTaskId: "mirror" },
    { remoteComputerId: "studio" },
  ])
    assert.equal(matches({ ...task, ...change }), false);
  for (const change of [{ archived: true }, { readOnlyReason: "Closed" }, { orchestrator: { taskId: "other" } }])
    assert.equal(matches(task, { ...session, ...change }), false);
});

test("a task Chat keeps its Orchestrator mark, so the sidebar hides it until it is moved there", () => {
  const state = { sessions: { 7: { id: 7, title: "Fix the rest timer", summary: { count: 2 } } } };
  const marked = withTaskChat(state, 7, { taskId: "task", hidden: true, accounts: { claude: "personal" } });
  assert.deepEqual(marked.sessions[7].orchestrator, { taskId: "task", hidden: true, accounts: { claude: "personal" } });
  assert.equal(isHiddenTaskChat(marked.sessions[7]), true);
  assert.equal(isListedChat(marked.sessions[7], 2), false);
  const shown = withTaskChat(marked, 7, { hidden: false });
  assert.deepEqual(shown.sessions[7].orchestrator, { taskId: "task", hidden: false, accounts: { claude: "personal" } });
  assert.equal(isListedChat(shown.sessions[7], 2), true);
  assert.equal(withTaskChat(state, 99, { hidden: true }), state);
});

test("clearing a task's block removes it for the Chat's viewers too, through the state patch", () => {
  const blocked = { reason: "Sign in to resend", at: 1 };
  const state = { sessions: { 7: { id: 7, orchestrator: { taskId: "task", hidden: true, blocked } } } };
  const cleared = withTaskChat(state, 7, { blocked: undefined });
  assert.deepEqual(cleared.sessions[7].orchestrator, { taskId: "task", hidden: true });
  const patch = JSON.parse(JSON.stringify(diffState(state, cleared)));
  assert.deepEqual(applyStatePatch(state, patch).sessions[7].orchestrator, { taskId: "task", hidden: true });
});

test("Angelo never routes a task to a signed-out account, whose empty usage would read as least used", async () => {
  const signedOut = { provider: "claude", windows: [], account: { id: "default", state: "signed-out" } };
  const personal = { provider: "claude", windows: [{ usedPercent: 40 }, { usedPercent: 12 }], account: { id: "personal", state: "ready" } };
  const checking = { provider: "claude", windows: [], account: { id: "checking", state: "unknown" } };
  assert.deepEqual(signedInAccountUsage({ providers: [signedOut, personal, checking] }), [{ provider: "claude", accountId: "personal", usedPercent: 40 }]);
  const choose = (providers) =>
    createAccounts({
      ports: { selectedAccount: () => "team", accountUsage: async () => signedInAccountUsage({ providers }) },
      settings: () => ({ account: "least-used", roles: [] }),
      now: () => 0,
    }).roleWithRoom({ provider: "claude" }, "/project");
  assert.equal((await choose([signedOut, personal])).account.accountId, "personal");
  assert.equal((await choose([signedOut])).account.accountId, "team");
});

test("a full account's available time comes from its last full window to reset", () => {
  const provider = "claude";
  const account = { id: "team", state: "ready" };
  const windows = [
    { usedPercent: 100, resetsAt: "2026-12-08T17:00:00Z" },
    { usedPercent: 100, resetsAt: "2026-12-09T22:00:00Z" },
    { usedPercent: 13, resetsAt: "2026-12-11T22:00:00Z" },
  ];
  const now = Date.parse("2026-12-08T12:00:00Z");
  assert.deepEqual(signedInAccountUsage({ providers: [{ provider, account, windows }] }, now), [
    { provider, accountId: "team", usedPercent: 100, resetsAt: "2026-12-09T22:00:00.000Z" },
  ]);
  windows[0].resetsAt = null;
  assert.equal(signedInAccountUsage({ providers: [{ provider, account, windows }] }, now)[0].resetsAt, undefined);
});

test("a cached window whose reset has passed no longer keeps the account full, so Angelo doesn't call it out of limit", async () => {
  const now = Date.parse("2026-12-08T18:00:00Z");
  const team = {
    provider: "claude",
    account: { id: "team", state: "ready" },
    windows: [
      { usedPercent: 100, resetsAt: "2026-12-08T17:00:00Z" },
      { usedPercent: 13, resetsAt: "2026-12-11T22:00:00Z" },
    ],
  };
  assert.deepEqual(signedInAccountUsage({ providers: [team] }, now), [{ provider: "claude", accountId: "team", usedPercent: 13 }]);
  const route = await createAccounts({
    ports: { selectedAccount: () => "team", accountUsage: async () => signedInAccountUsage({ providers: [team] }, now) },
    settings: () => ({ account: "least-used", roles: [] }),
    now: () => now,
  }).roleWithRoom({ provider: "claude" }, "/project");
  assert.equal(route.exhausted, undefined);
  assert.equal(route.account.accountId, "team");
});

test("a full Antigravity quota limits only the models that draw on it", async () => {
  const now = Date.parse("2026-12-08T12:00:00Z");
  const providers = [
    {
      provider: "antigravity",
      account: { id: "default", state: "ready" },
      windows: [
        { id: "gemini:5h", usedPercent: 10, resetsAt: "2026-12-08T17:00:00Z" },
        { id: "antigravity:claude-and-gpt:weekly", usedPercent: 100, resetsAt: "2026-12-10T00:00:00Z" },
      ],
    },
  ];
  const accounts = createAccounts({
    ports: { selectedAccount: () => "default", accountUsage: async () => signedInAccountUsage({ providers }, now) },
    settings: () => ({ account: "least-used", roles }),
    now: () => now,
  });
  let roles = [];
  const gemini = await accounts.roleWithRoom({ provider: "antigravity", model: "gemini-4-argon" }, "/project");
  assert.equal(gemini.account.accountId, "default");
  assert.equal(gemini.exhausted, undefined);
  const claude = await accounts.roleWithRoom({ provider: "antigravity", model: "antigravity:claude-opus-5-5" }, "/project");
  assert.deepEqual(claude.exhausted, [{ provider: "antigravity", resetsAt: Date.parse("2026-12-10T00:00:00Z") }]);
  roles = [{ id: "fast", name: "Fast", provider: "antigravity", model: "gemini-4-argon" }];
  const fallback = await accounts.roleWithRoom({ provider: "antigravity", model: "antigravity:claude-opus-5-5" }, "/project");
  assert.equal(fallback.role.id, "fast");
  assert.equal(fallback.account.accountId, "default");
});

test("the router runs on the selected account unless it is signed out, then on a signed-in one, and on none when no account is", () => {
  const { routerAccount } = require("./orchestrator-wiring.cjs");
  const codex = (selectedId, ...accounts) => ({ providers: [{ provider: "codex", selectedId, accounts }] });
  const signedOut = { id: "default", state: "signed-out" };
  const work = { id: "work", state: "ready" };
  assert.equal(routerAccount(codex("default", signedOut, work), "codex"), "work");
  assert.equal(routerAccount(codex("default", { id: "default", state: "ready" }, work), "codex"), "default");
  assert.equal(routerAccount(codex("default", { id: "default", state: "unknown" }, work), "codex"), "default");
  assert.equal(routerAccount(codex("default", { id: "default", state: "error" }), "codex"), "default");
  assert.equal(routerAccount(codex("default", signedOut), "codex"), null);
  assert.equal(routerAccount(codex("default", signedOut, work), "claude"), "default");
});

test("a router whose selected account is signed out rechecks the accounts at most once a minute, so a CLI sign-in reaches it", async () => {
  const { routerModels } = require("./orchestrator-wiring.cjs");
  let clock = 0;
  const lists = [];
  const accounts = {
    snapshot: () => ({ providers: [{ provider: "claude", selectedId: "default", accounts: [{ id: "default", state: "signed-out" }] }] }),
    list: async (refresh) => lists.push(refresh),
  };
  const used = [];
  const routing = { forAccount: async (provider, accountId) => (used.push(accountId), { command: "/cli/claude" }) };
  const call = routerModels({ accounts, routing, clientVersion: "test", now: () => clock })({ provider: "claude", model: "haiku" });
  await assert.rejects(call({ system: "s", prompt: "p" }), /no account is signed in/);
  await assert.rejects(call({ system: "s", prompt: "p" }), /no account is signed in/);
  clock = 60_000;
  await assert.rejects(call({ system: "s", prompt: "p" }), /no account is signed in/);
  assert.deepEqual(lists, [true, true]);
  assert.deepEqual(used, []);
});

test("a stopped lookup that left its Chat's queue as it was removed counts as not removed, so its turn gets interrupted", async () => {
  const { lookupQueue } = require("./orchestrator-wiring.cjs");
  const states = { get: async () => ({ sessions: { 7: { queued: [{ id: "q1", clientMessageId: "m1" }] } } }) };
  let started = false;
  const removals = [];
  const commands = { get: () => async (_event, key, id) => (removals.push([key, id]), !started) };
  const queue = lookupQueue(states, commands);
  assert.equal(await queue.removeQueued("/home#7", "m1"), true);
  started = true;
  assert.equal(await queue.removeQueued("/home#7", "m1"), false, "the Chat started it between the read and the removal");
  assert.equal(await queue.removeQueued("/home#7", "missing"), false);
  assert.deepEqual(removals, [
    ["/home#7", "q1"],
    ["/home#7", "q1"],
  ]);
  assert.equal(await queue.queued("/home#7", "m1"), true);
});

test("a lookup's turn is interrupted only while it still runs and is still that lookup's, decided in the same state update", async () => {
  const { lookupQueue } = require("./orchestrator-wiring.cjs");
  const log = [];
  let active = "m1";
  const state = {
    sessions: { 7: {} },
    messages: [
      { session_id: 7, role: "user", clientMessageId: "m1" },
      { session_id: 7, role: "assistant" },
      { session_id: 8, role: "user", clientMessageId: "other" },
    ],
  };
  let tail = Promise.resolve();
  const states = { update: (_path, change) => (tail = tail.then(() => ({ state: change(state) }))) };
  const agents = { interrupt: async (key) => void log.push(`interrupt ${key}`) };
  const queue = lookupQueue(states, { get: () => async () => true }, { activeTurn: () => active && { starter: active } }, agents);
  const ownerSays = () =>
    states.update(
      "/home",
      (current) => (log.push("owner steers"), current.messages.push({ session_id: 7, role: "user", body: "typed by the owner" }), current),
    );

  const stopping = queue.interruptTurn("/home#7", "m1");
  const steering = ownerSays();
  assert.equal(await stopping, true);
  await steering;
  assert.deepEqual(log, ["interrupt /home#7", "owner steers"], "the interrupt goes out before the owner's message lands");

  log.length = 0;
  assert.equal(await queue.interruptTurn("/home#7", "m1"), false, "the running turn is the owner's now");
  active = "owner-2";
  state.messages.push({ session_id: 7, role: "user", clientMessageId: "m2" });
  assert.equal(await queue.interruptTurn("/home#7", "m2"), false, "a lookup that steered the owner's turn doesn't own it");
  active = false;
  assert.equal(await queue.interruptTurn("/home#7", "m2"), false, "no turn runs");
  assert.deepEqual(log, []);
});

test("stopping a lookup whose turn waits for a provider handoff cancels the handoff instead of interrupting", async () => {
  const { lookupQueue } = require("./orchestrator-wiring.cjs");
  const log = [];
  const state = { sessions: { 7: {} }, messages: [{ session_id: 7, role: "user", clientMessageId: "m1" }] };
  const states = { update: async (_path, change) => ({ state: change(state) }) };
  const chats = {
    activeTurn: () => ({ starter: "m1" }),
    preparing: new Map([["/home#7", {}]]),
    cancelHandoff: async (key) => void log.push(`cancel handoff ${key}`),
  };
  const queue = lookupQueue(states, { get: () => async () => true }, chats, { interrupt: async (key) => void log.push(`interrupt ${key}`) });
  assert.equal(await queue.interruptTurn("/home#7", "m1"), true);
  assert.deepEqual(log, ["cancel handoff /home#7"]);
});

test("call triage prefers Claude only when its CLI is installed and an account can answer", () => {
  const snapshot = (claude) => ({
    providers: [{ provider: "codex", selectedId: "default", accounts: [{ id: "default", state: "ready" }] }, ...(claude ? [claude] : [])],
  });
  const ready = { provider: "claude", installed: true, selectedId: "default", accounts: [{ id: "default", state: "ready" }] };
  assert.equal(claudeSignedIn(snapshot(ready)), true);
  assert.equal(claudeSignedIn(snapshot({ ...ready, installed: false, accounts: [{ id: "default", state: "unknown" }] })), false);
  assert.equal(claudeSignedIn(snapshot({ ...ready, accounts: [{ id: "default", state: "signed-out" }] })), false);
  assert.equal(claudeSignedIn(snapshot(null)), false);
});

test("Angelo's notice names the Chat that did the work, and a snoozed Chat's finished work stays quiet but its failure doesn't", () => {
  const sessions = { "/p#3": { snoozed_until: 5000 }, "/p#4": { snoozed_until: 500 } };
  const options = { name: "Angelo", sessionOf: (key) => sessions[key], now: 1000 };
  const message = { id: "m1", text: "Merge the PR finished: merged #12." };
  assert.deepEqual(angeloNotice(message, { source: "/p#4" }, options), {
    chatId: "milagre-angelo",
    requestId: "angelo:m1",
    title: "Angelo",
    body: message.text,
    source: "/p#4",
  });
  assert.equal(angeloNotice(message, { source: "/p#3" }, options), null, "snoozed until 5000");
  assert.equal(angeloNotice(message, { source: "/p#3", urgent: true }, options)?.requestId, "angelo:m1", "a failure reaches you anyway");
  assert.equal(angeloNotice(message, undefined, options)?.source, undefined);
  assert.equal(angeloNotice(message, { title: "Angelo has an idea" }, options)?.title, "Angelo has an idea", "an idea names itself");
});
