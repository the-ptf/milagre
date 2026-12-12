const test = require("node:test");
const assert = require("node:assert/strict");
const { createAngeloBabysit, passOutcomes } = require("./angelo-babysit.cjs");

const ORIGIN = "/project#2";
const URL = "https://github.com/the-ptf/milagre-ade/pull/42";
const ANGELO = {
  enabled: true,
  babysitSidebarChats: true,
  babysitTakeOver: "idle",
  babysitTasks: true,
  babysitMemory: true,
  babysitLearn: true,
  babysitNotifyReady: true,
};

function harness({ angelo = ANGELO, reply = "", runs = {}, snapshot = null, busy = false } = {}) {
  const routines = new Map();
  const sessions = { 2: { worktree_id: 1, workspacePath: "/wt" } };
  const answered = [];
  const learned = [];
  const notices = [];
  let made = 3;
  const store = {
    create: (routine) => {
      const created = { ...routine, id: `r${routines.size + 1}`, enabled: true, createdAt: 1 };
      routines.set(created.id, created);
      return created;
    },
    get: (id) => routines.get(id) ?? null,
    runs: () => [],
    prSnapshot: () => (snapshot ? { snapshot } : null),
  };
  const chats = {
    runs,
    emptyChat: async () => made++,
    turnSettings: () => ({ provider: "claude", model: "opus" }),
    isBusy: () => busy,
  };
  const babysit = createAngeloBabysit({
    file: null,
    store,
    chats,
    replyText: () => reply,
    checkTarget: async (target) => target,
    keepTarget: async () => {},
    track: () => {},
    changed: () => {},
    cachedState: () => ({ sessions, worktrees: { 1: { path: "/wt" } } }),
    notifyWaiting: (notice) => notices.push(notice),
    now: () => 1000,
  });
  babysit.use({
    settings: () => angelo,
    memory: () => "\n\nWhat Angelo knows: prefers squash merges.",
    learn: (text) => learned.push(text),
    answer: async (chatId, requestId, answers) => answered.push({ chatId, requestId, answers }),
  });
  const open = (options = {}) =>
    babysit.createBabysit({ chatId: ORIGIN, url: URL, repo: "github.com/the-ptf/milagre-ade", number: 42, settings: { level: 3 }, ...options });
  return { babysit, open, answered, learned, notices, sessions };
}

test("a pass's reply ends in Fixed, Answered and Left alone lines, read with their commit", () => {
  const items = passOutcomes(
    "Done.\n- **Fixed:** null check in the parser (`abc1234`)\nAnswered: @mira about the timeout\nLeft alone: a style nit, out of scope",
    5,
  );
  assert.deepEqual(items, [
    { kind: "fixed", text: "null check in the parser", sha: "abc1234", at: 5 },
    { kind: "answered", text: "@mira about the timeout", at: 5 },
    { kind: "left", text: "a style nit, out of scope", at: 5 },
  ]);
});

test("an outcome line that says nothing was done adds nothing to the tray", () => {
  assert.deepEqual(passOutcomes("Fixed: none (Level 1 only reports).\nAnswered: None. I posted nothing.\nLeft alone: the trailing-period request", 5), [
    { kind: "left", text: "the trailing-period request", at: 5 },
  ]);
});

test("a sidebar Chat's PR goes to Angelo's own Chat with its memory, and the Chat that opened it shows a tray", async () => {
  const { babysit, open } = harness();
  const routine = await open();
  const plan = babysit.plan(routine);
  assert.equal(plan.whileBusy, false);
  assert.match(plan.prompt, /You are Angelo/);
  assert.match(plan.prompt, /prefers squash merges/);
  const runner = await babysit.runner(routine, { id: "run1", event: { summary: "" } });
  assert.equal(runner.chatId, "/project#3");
  assert.equal(runner.settings.provider, "claude");
  const status = babysit.status(ORIGIN);
  assert.equal(status.state, "waiting");
  assert.equal(status.runnerChatId, "/project#3");
  assert.equal(status.cwd, "/wt");
  assert.equal(status.memory, true);
});

test("with the sidebar switch off, a task Chat on the board or Babysit PRs off, the pass stays in the Chat as before", async () => {
  const off = harness({ angelo: { ...ANGELO, babysitSidebarChats: false } });
  assert.equal(off.babysit.plan(await off.open()), null);
  assert.equal(off.babysit.status(ORIGIN), null);
  const board = harness();
  assert.equal(board.babysit.plan(await board.open({ onBoard: true })), null);
  const tasksOff = harness({ angelo: { ...ANGELO, babysitTasks: false } });
  assert.equal(await tasksOff.open({ onBoard: true, babysitOn: false }), null);
  const babysitOff = harness();
  assert.equal(await babysitOff.open({ babysitOn: false }), null);
});

test("Ask each time holds every pass until the owner lets Angelo babysit it, and Not now gives it back to the Chat", async () => {
  const { babysit, open } = harness({ angelo: { ...ANGELO, babysitTakeOver: "ask" } });
  const routine = await open();
  assert.deepEqual(babysit.plan(routine), { hold: true });
  assert.equal(babysit.status(ORIGIN).state, "asking");
  await babysit.act(ORIGIN, "accept");
  assert.ok(babysit.plan(routine).prompt);
  await babysit.act(ORIGIN, "decline");
  assert.equal(babysit.plan(routine), null);
});

test("handing the PR back holds Angelo's passes until the owner's next turn in the Chat ends", async () => {
  const { babysit, open } = harness();
  const routine = await open();
  assert.equal((await babysit.act(ORIGIN, "hand-back")).state, "held");
  assert.deepEqual(babysit.plan(routine), { hold: true });
  babysit.observe(ORIGIN, { type: "turn-completed" });
  assert.equal(babysit.status(ORIGIN).state, "waiting");
});

test("a question Angelo asks shows in the tray, and the owner's answer reaches its Chat and its memory", async () => {
  const question = { id: "q", header: "Timeout", question: "Raise the timeout or retry?", options: [{ label: "Retry" }, { label: "Raise" }] };
  const runs = { "/project#3": { questions: [{ requestId: "ask1", questions: [question] }], approvals: [], answered: {} } };
  const { babysit, open, answered, learned } = harness({ runs });
  const routine = await open();
  await babysit.runner(routine, { id: "run1", event: { summary: "Review comment from @mira: retry instead?" } });
  const status = babysit.status(ORIGIN);
  assert.equal(status.state, "needs-you");
  assert.equal(status.attention.question.question, "Raise the timeout or retry?");
  await babysit.act(ORIGIN, "answer", { requestId: "ask1", answers: { q: ["Retry"] } });
  assert.deepEqual(answered, [{ chatId: "/project#3", requestId: "ask1", answers: { q: ["Retry"] } }]);
  assert.equal(learned.length, 2);
  assert.match(learned[0], /code review comment.*@mira/);
  assert.match(learned[1], /answered: "Retry"/);
  await assert.rejects(babysit.act(ORIGIN, "answer", { requestId: "gone", answers: {} }), /already answered/);
});

test("what each pass did is read from the end of its reply when Angelo's turn ends", async () => {
  const { babysit, open } = harness({ reply: "Fixed: flaky test (`def5678`)\nLeft alone: naming nit" });
  const routine = await open();
  await babysit.runner(routine, { id: "run1", event: { summary: "" } });
  babysit.observe("/project#3", { type: "turn-completed" });
  assert.deepEqual(
    babysit.status(ORIGIN).items.map((item) => [item.kind, item.text]),
    [
      ["fixed", "flaky test"],
      ["left", "naming nit"],
    ],
  );
});

test("a green stop leaves the tray ready to merge, tells the owner once, and Dismiss hides it", async () => {
  const { babysit, open, notices } = harness();
  const routine = await open();
  babysit.noteStopped(routine, "green");
  babysit.noteStopped(routine, "green");
  assert.equal(babysit.status(ORIGIN).state, "ready");
  assert.equal(notices.length, 1);
  assert.equal(notices[0].title, "PR #42 is ready to merge");
  babysit.noteStopped(routine, "merged");
  assert.equal(babysit.status(ORIGIN).state, "merged");
  await babysit.act(ORIGIN, "dismiss");
  assert.equal(babysit.status(ORIGIN), null);
});

test("a pass Angelo is still running shows as working even on a PR that could merge", async () => {
  const green = {
    state: "OPEN",
    isDraft: false,
    mergeable: "MERGEABLE",
    failingChecks: [],
    pendingChecks: 0,
    unresolvedThreads: [],
    reviewDecision: null,
    totalChecks: 2,
  };
  const idle = harness({ snapshot: green });
  await idle.babysit.runner(await idle.open(), { id: "run1", event: { summary: "" } });
  assert.equal(idle.babysit.status(ORIGIN).state, "ready");
  const busy = harness({ snapshot: green, busy: true });
  await busy.babysit.runner(await busy.open(), { id: "run1", event: { summary: "" } });
  assert.equal(busy.babysit.status(ORIGIN).state, "working");
});
