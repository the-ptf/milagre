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

const green = {
  mergeState: "CLEAN",
  headOid: "a".repeat(40),
  state: "OPEN",
  failingChecks: [],
  pendingChecks: 0,
  unresolvedThreads: [],
  reviewDecision: null,
  totalChecks: 4,
};

function harness({
  file = null,
  changed = () => {},
  emit,
  emptyChat,
  archiveRunChat,
  cancelLimitResume,
  routines = new Map(),
  writeMode,
  read = async () => green,
  angelo = ANGELO,
  reply = "",
  runs = {},
  history = [],
  snapshot = null,
  busy = false,
  turnHolds,
  stopping,
  accepted = true,
  saved = null,
  merge = async () => {},
} = {}) {
  const sessions = { 2: { worktree_id: 1, workspacePath: "/wt" } };
  const answered = [];
  const learned = [];
  const notices = [];
  const stopped = [];
  let made = 3;
  const store = {
    list: () => [...routines.values()],
    remove: (id) => routines.delete(id),
    create: (routine) => {
      const created = { ...routine, id: `r${routines.size + 1}`, enabled: true, createdAt: 1 };
      routines.set(created.id, created);
      return created;
    },
    get: (id) => routines.get(id) ?? null,
    complete: (id, reason) => Object.assign(routines.get(id), { completedAt: 1000, enabled: false, completedReason: reason }),
    runs: () => history,
    prSnapshot: () => (snapshot ? { snapshot } : null),
  };
  const turns = new Map([["/project#3", { guard: { runner: true } }]]);
  const chats = {
    turns,
    writeMode,
    runs,
    emptyChat: emptyChat ?? (async () => made++),
    cancelLimitResume,
    turnSettings: () => (saved ? null : { provider: "claude", model: "opus" }),
    turnHolds,
    isBusy: (id) => (typeof busy === "function" ? busy(id) : busy),
  };
  const babysit = createAngeloBabysit({
    file,
    read,
    merge,
    archiveRunChat,
    chatSettings: () => saved,
    store,
    chats,
    replyText: () => reply,
    checkTarget: async (target) => target,
    keepTarget: async () => {},
    track: () => {},
    changed,
    emit,
    cachedState: () => ({ sessions, worktrees: { 1: { path: "/wt" } } }),
    notifyWaiting: (notice) => notices.push(notice),
    now: () => 1000,
  });
  babysit.use({
    settings: () => angelo,
    memory: () => "\n\nWhat Angelo knows: prefers squash merges.",
    learn: (text) => learned.push(text),
    stop: async (chatId) => {
      stopped.push(chatId);
      await stopping;
      if (busy === true) busy = false;
      delete runs[chatId];
    },
    answer: async (chatId, requestId, answers, images, summary) => {
      answered.push({ chatId, requestId, answers, summary });
      return accepted;
    },
  });
  const open = (options = {}) =>
    babysit.createBabysit({ chatId: ORIGIN, url: URL, repo: "github.com/the-ptf/milagre-ade", number: 42, settings: { level: 3 }, ...options });
  return { babysit, open, answered, learned, notices, sessions, stopped, turns };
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
  assert.equal(await tasksOff.open({ onBoard: true, babysitOn: true }), null);
  assert.ok(await tasksOff.open({ onBoard: false, babysitOn: true }));
  assert.ok(await board.open({ onBoard: true, babysitOn: false }));
  const babysitOff = harness();
  assert.equal(await babysitOff.open({ babysitOn: false }), null);
});

test("turning off sidebar enrollment leaves existing watches and retries under their own controls", async () => {
  const angelo = { ...ANGELO };
  const { babysit, open, sessions } = harness({ angelo });
  const watch = await open();
  const { chatId } = await babysit.runner(watch, { id: "run1" });
  sessions[3] = { routine: { routineId: watch.id } };
  angelo.babysitSidebarChats = false;
  assert.match(babysit.plan(watch).prompt, /prefers squash merges/);
  const retry = babysit.resumePolicy(chatId);
  assert.equal(retry.allowed(), true);
  angelo.babysitMemory = false;
  assert.doesNotMatch(babysit.plan(watch).prompt, /prefers squash merges/);
  watch.enabled = false;
  assert.equal(retry.allowed(), false);
  assert.equal(babysit.status(ORIGIN).state, "paused");
});

test("Ask once per PR holds passes until acceptance and ignores late decisions from another client", async () => {
  const { babysit, open } = harness({ angelo: { ...ANGELO, babysitTakeOver: "ask" } });
  const routine = await open();
  assert.deepEqual(babysit.plan(routine), { hold: true });
  await assert.rejects(babysit.act(ORIGIN, "dismiss", { routineId: routine.id }), /finished watch/);
  assert.equal(babysit.status(ORIGIN).state, "asking");
  await babysit.act(ORIGIN, "accept", { routineId: routine.id });
  const runner = await babysit.runner(routine, { id: "run1" });
  for (const action of ["decline", "accept"]) {
    await assert.rejects(babysit.act(ORIGIN, action, { routineId: routine.id }), /no longer waiting/);
  }
  assert.equal(babysit.status(ORIGIN).runnerChatId, runner.chatId);
  assert.ok(babysit.plan(routine).prompt);
});

test("Not now gives a pending watch back to the Chat and a late acceptance cannot reclaim it", async () => {
  const { babysit, open } = harness({ angelo: { ...ANGELO, babysitTakeOver: "ask" } });
  const routine = await open();
  await babysit.act(ORIGIN, "decline", { routineId: routine.id });
  await assert.rejects(babysit.act(ORIGIN, "accept", { routineId: routine.id }), /no longer in the tray/);
  assert.equal(babysit.plan(routine), null);
});

test("handing the PR back holds Angelo's passes until the owner's next turn in the Chat ends", async () => {
  const { babysit, open } = harness();
  const routine = await open();
  assert.equal((await babysit.act(ORIGIN, "hand-back", { routineId: routine.id })).state, "held");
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
  assert.equal(status.paused, false);
  assert.equal(status.attention.questions[0].question, "Raise the timeout or retry?");
  routine.enabled = false;
  assert.deepEqual(babysit.status(ORIGIN), { ...status, paused: true });
  routine.enabled = true;
  assert.deepEqual(babysit.status(ORIGIN), status);
  await babysit.act(ORIGIN, "answer", { routineId: routine.id, requestId: "ask1", answers: { q: ["Retry"] } });
  assert.deepEqual(answered, [{ chatId: "/project#3", requestId: "ask1", answers: { q: ["Retry"] }, summary: "Retry" }]);
  assert.equal(learned.length, 2);
  assert.match(learned[0], /code review comment.*@mira/);
  assert.match(learned[1], /answered: "Retry"/);
  await assert.rejects(babysit.act(ORIGIN, "answer", { routineId: routine.id, requestId: "gone", answers: {} }), /no longer waiting/);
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
  babysit.snapshotChanged(routine, green, true);
  Object.assign(routine, { enabled: false, completedAt: 1000, completedReason: "green" });
  babysit.noteStopped(routine, "green");
  babysit.noteStopped(routine, "green");
  await assert.rejects(babysit.act(ORIGIN, "dismiss", { routineId: routine.id }), /finished watch/);
  assert.equal(babysit.status(ORIGIN).state, "ready");
  assert.equal(babysit.status(ORIGIN).paused, false);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].title, "PR #42 is ready to merge");
  babysit.noteStopped(routine, "merged");
  assert.equal(babysit.status(ORIGIN).state, "merged");
  await babysit.act(ORIGIN, "dismiss", { routineId: routine.id });
  assert.equal(babysit.status(ORIGIN), null);
});

test("a pass Angelo is still running shows as working even on a PR that could merge", async () => {
  const passing = {
    headOid: "abc",
    state: "OPEN",
    isDraft: false,
    mergeable: "MERGEABLE",
    mergeState: "CLEAN",
    failingChecks: [],
    pendingChecks: 0,
    unresolvedThreads: [],
    reviewDecision: null,
    totalChecks: 2,
  };
  const idle = harness({ snapshot: passing });
  await idle.babysit.runner(await idle.open(), { id: "run1", event: { summary: "" } });
  assert.equal(idle.babysit.status(ORIGIN).state, "ready");
  const busy = harness({ snapshot: passing, busy: true });
  await busy.babysit.runner(await busy.open(), { id: "run1", event: { summary: "" } });
  assert.equal(busy.babysit.status(ORIGIN).state, "working");
});

test("a missing Angelo record holds a delegated pass and stale actions cannot apply to a newer PR", async () => {
  const { babysit, open } = harness({ angelo: { ...ANGELO, babysitTakeOver: "ask" } });
  const first = await open();
  assert.deepEqual(harness().babysit.plan(first), { hold: true });
  const second = await open({ number: 43 });
  await assert.rejects(babysit.act(ORIGIN, "accept", { routineId: first.id }), /no longer in the tray/);
  assert.deepEqual(babysit.plan(second), { hold: true });
});

test("the runner uses saved settings and hand-back stops its pending approval", async () => {
  const saved = { provider: "codex", model: "test", permissionMode: "ask" };
  const { babysit, open, stopped } = harness({ saved, runs: { "/project#3": { approvals: [{ requestId: "a1", title: "Run?" }] } } });
  const routine = await open({ settings: { ownRule: true, ownRuleText: "Stop after review" } });
  const runner = await babysit.runner(routine, { id: "run1" });
  assert.deepEqual(runner.settings, saved);
  assert.ok(babysit.ownsStopRule(runner.chatId, routine));
  assert.equal(babysit.ownsStopRule("/project#4", routine), false);
  assert.equal(babysit.status(ORIGIN).state, "needs-you");
  const next = await babysit.act(ORIGIN, "hand-back", { routineId: routine.id });
  assert.deepEqual(stopped, [runner.chatId]);
  assert.equal(next.state, "held");
  assert.equal(next.attention, null);
});

test("a complete custom and multi-select reply is required and a refused reply never teaches Angelo", async () => {
  const questions = [
    { id: "a", question: "Where?", allowOther: true },
    { id: "b", question: "Which?", multiSelect: true },
  ];
  const runs = { "/project#3": { questions: [{ requestId: "ask", questions }] } };
  const { babysit, open, learned, answered } = harness({ runs, accepted: false });
  const routine = await open();
  await babysit.runner(routine, { id: "run1" });
  assert.deepEqual(babysit.status(ORIGIN).attention.questions, questions);
  const input = { routineId: routine.id, requestId: "ask", answers: { a: ["Canada"] } };
  await assert.rejects(babysit.act(ORIGIN, "answer", input), /every question/);
  assert.equal(answered.length, 0);
  input.answers.b = ["One", "Two"];
  await assert.rejects(babysit.act(ORIGIN, "answer", input), /no longer waiting/);
  assert.deepEqual(answered[0].answers, input.answers);
  assert.deepEqual(learned, []);
});

test("the final green snapshot binds Merge to the watched repo and head and the tray ends as merged", async () => {
  const merged = [];
  const { babysit, open } = harness({
    read: async (_pr, options) => {
      assert.equal(options.confirming, true);
      return green;
    },
    merge: async (pr) => merged.push(pr),
  });
  const routine = await open();
  babysit.snapshotChanged(routine, green, true);
  routine.completedAt = 1;
  babysit.noteStopped(routine, "green");
  const { pr, routineId } = babysit.status(ORIGIN);
  assert.equal(pr.head, "a".repeat(40));
  const action = (patch) => babysit.act(ORIGIN, "merge", { routineId, ...pr, ...patch });
  await assert.rejects(action({ repo: "github.com/other/app" }), /PR changed/);
  await assert.rejects(action({ head: "b".repeat(40) }), /PR changed/);
  assert.equal(merged.length, 0);
  assert.equal((await action({})).state, "merged");
  assert.deepEqual(merged, [pr]);
  await assert.rejects(action({}), /PR changed/);
});

test("a new unresolved thread at confirmation blocks Merge even on the same head", async () => {
  const { babysit, open } = harness({
    snapshot: green,
    read: async () => ({ ...green, unresolvedThreads: ["new-thread"] }),
    merge: async () => assert.fail("review changed"),
  });
  await open();
  const { pr, routineId } = babysit.status(ORIGIN);
  await assert.rejects(babysit.act(ORIGIN, "merge", { routineId, ...pr }), /PR changed/);
  assert.equal(babysit.status(ORIGIN).state, "waiting");
});

test("a runner awaiting an image wins over a newer closed PR and records a masked summary", async () => {
  const questions = [
    { id: "pic", question: "Show me" },
    { id: "secret", secret: true, question: "Key" },
  ];
  const runs = { "/project#3": { questions: [{ requestId: "q", questions }] } };
  const { babysit, open, answered, learned } = harness({ runs });
  const first = await open();
  await babysit.runner(first, { id: "run1" });
  babysit.noteStopped(await open({ number: 43 }), "closed");
  assert.equal(babysit.status(ORIGIN).routineId, first.id);
  await babysit.act(ORIGIN, "answer", { routineId: first.id, requestId: "q", answers: { pic: [], secret: ["value"] }, images: { pic: ["one", "two"] } });
  assert.equal(answered[0].summary, "2 images, [hidden answer]");
  assert.deepEqual(learned, []);
});

test("a green stop waits for acceptance and a fresh check before Merge, then reconciles an external merge", async () => {
  const { babysit, open, notices } = harness({
    angelo: { ...ANGELO, babysitTakeOver: "ask" },
    read: async () => ({ ...green, pendingChecks: 1 }),
    merge: async () => assert.fail("not ready"),
  });
  const routine = await open();
  babysit.snapshotChanged(routine, green, true);
  Object.assign(routine, { completedAt: 1, completedReason: "green" });
  babysit.noteStopped(routine, "green");
  assert.deepEqual(notices, []);
  const { pr, routineId } = await babysit.act(ORIGIN, "accept", { routineId: routine.id });
  assert.equal(notices.length, 1);
  await assert.rejects(babysit.act(ORIGIN, "merge", { routineId, ...pr }), /PR changed/);
  assert.equal(babysit.status(ORIGIN).state, "ended");
  assert.deepEqual(babysit.completedTrays(), [routine]);
  babysit.snapshotChanged(routine, { ...green, state: "MERGED" }, true);
  assert.equal(babysit.status(ORIGIN).state, "merged");
  assert.deepEqual(babysit.completedTrays(), []);
});

test("the stop rule preserves the runner's last reply", async () => {
  const { babysit, open, turns } = harness({ reply: "Fixed: final issue (aabbccd)" });
  const routine = await open();
  const runner = await babysit.runner(routine, { id: "run1" });
  babysit.noteStopped(routine, "own-rule");
  babysit.observe(runner.chatId, { type: "turn-completed" });
  assert.equal(babysit.status(ORIGIN).stopReason, "own-rule");
  assert.equal(babysit.status(ORIGIN).items[0].sha, "aabbccd");
  assert.equal(babysit.observe(runner.chatId, { type: "question-request" }), ORIGIN);
  turns.set(runner.chatId, { prompt: "Manual follow-up" });
  assert.equal(babysit.observe(runner.chatId, { type: "question-request" }), undefined);
  babysit.observe(runner.chatId, { type: "turn-completed" });
  assert.equal(babysit.status(ORIGIN).items.length, 1);
});

test("missing ownership state requires a new decision from the origin Chat", async () => {
  const routines = new Map();
  const routine = await harness({ routines }).open();
  const { babysit } = harness({ routines });
  assert.equal(babysit.status(ORIGIN).state, "asking");
  assert.deepEqual(babysit.plan(routine), { hold: true });
  await babysit.act(ORIGIN, "accept", { routineId: routine.id });
  assert.equal(babysit.status(ORIGIN).state, "waiting");
  assert.ok(babysit.plan(routine).prompt);
});

test("runner launch requires the same permission mode and revision with no pending change", async () => {
  const writeMode = require("../agents/mode-writes.cjs").createModeWrites();
  const { open, babysit, sessions } = harness({ writeMode });
  sessions[2].permissionMode = "full";
  const routine = await open();
  const runner = await babysit.runner(routine, { id: "run1" });
  assert.equal(runner.authorized(), true);
  sessions[2].permissionMode = "ask";
  assert.equal(runner.authorized(), false);
  sessions[2].permissionMode = "full";
  const wait = Promise.withResolvers();
  const writing = writeMode(ORIGIN, "ask", { live: () => wait.promise, note: async () => {} });
  assert.equal(runner.authorized(), false);
  const during = await babysit.runner(routine, { id: "run2" });
  assert.equal(during.authorized(), false);
  wait.resolve();
  await writing;
  assert.equal(runner.authorized(), false);
});

test("Stop watching fences pending runner commits and archives only a newly committed hidden runner", async () => {
  for (const phase of ["pending", "hidden", "kept", "retry", "bound", "sent"]) {
    const committed = phase !== "pending";
    const gate = Promise.withResolvers();
    let cancellations = 0;
    const routines = new Map();
    const { babysit, open, sessions } = harness({
      routines,
      emptyChat: async (_project, _worktree, { assertActive, origin }) => {
        if (!committed) await gate.promise;
        assertActive();
        sessions[3] = { id: 3, routine: { ...origin, hidden: true } };
        await gate.promise;
        return 3;
      },
      cancelLimitResume: async (...args) => {
        assert.deepEqual(args, ["/project", 3, undefined, "retire"]);
        cancellations++;
        if (phase === "kept") sessions[3].routine.hidden = false;
      },
      archiveRunChat: async (chatId, runId) => {
        assert.equal(chatId, "/project#3");
        assert.equal(runId, "run");
        assert.equal(routines.has(routine.id), true);
        if (phase === "retry" && cancellations === 1) throw new Error("Archive failed");
        assert.equal(cancellations, phase === "retry" ? 2 : 1);
        sessions[3].archived = true;
      },
    });
    const routine = await open();
    const starting = babysit.runner(routine, { id: "run" });
    const stop = () => babysit.retire(routine.id, () => routines.delete(routine.id));
    const bound = phase === "bound" || phase === "sent";
    gate.resolve();
    if (bound) await starting;
    if (phase === "sent") babysit.observe("/project#3", { type: "message-sent", routineRunId: "run" });
    const stopping = stop();
    if (!bound) await assert.rejects(starting, /watch stopped/);
    if (phase === "retry") {
      await assert.rejects(stopping, /Archive failed/);
      assert.equal(routines.has(routine.id), true);
      assert.equal(await stop(), true);
    } else assert.equal(await stopping, true);
    if (committed) assert.equal(Boolean(sessions[3].archived), phase !== "kept" && phase !== "sent");
    else assert.equal(sessions[3], undefined);
    assert.equal(cancellations, phase === "retry" ? 2 : Number(committed));
    assert.equal(babysit.status(ORIGIN), null);
  }
});

test("a busy sibling runner holds passes and retries in its Worktree only", async () => {
  const active = new Set();
  const { babysit, open, sessions } = harness({ busy: (id) => active.has(id) });
  const first = await open();
  const second = await open({ number: 43 });
  const a = await babysit.runner(first, { id: "one" });
  const b = await babysit.runner(second, { id: "two" });
  active.add(a.chatId);
  assert.deepEqual(babysit.plan(second), { hold: true });
  await assert.rejects(babysit.beforeChatSend(b.chatId), { busy: true });
  sessions[4] = { id: 4, workspacePath: "/another" };
  assert.ok(babysit.plan(second).prompt);
  sessions[4].workspacePath = "/wt";
  active.clear();
  assert.ok(babysit.plan(second).prompt);
});

test("a failed ownership write leaves no invisible watch to block creation", async (t) => {
  const fixture = savedWatches(t);
  const { fs, sidecar, routines } = fixture;
  const { open, babysit } = harness(fixture);
  fs.mkdirSync(sidecar);
  await assert.rejects(open(), (error) => error.syscall === "rename");
  assert.equal(routines.size, 0);
  assert.equal(babysit.status(ORIGIN), null);
  fs.rmdirSync(sidecar);
  const watch = await open();
  assert.equal(routines.size, 1);
  assert.equal(babysit.status(ORIGIN).routineId, watch.id);
});

test("a missing sidecar restores terminal watches but requires fresh consent and readiness for green", async (t) => {
  for (const reason of ["closed", "merged", "expired", "green"]) {
    const fixture = savedWatches(t);
    const routine = await harness(fixture).open();
    Object.assign(routine, { completedAt: 123, enabled: false, completedReason: reason });
    fixture.fs.unlinkSync(fixture.sidecar);
    const { babysit } = harness(fixture);
    const status = babysit.status(ORIGIN);
    assert.equal(status.endedAt, 123);
    if (reason === "green") {
      assert.equal(status.state, "asking");
      assert.deepEqual(babysit.completedTrays(), [routine]);
      babysit.snapshotChanged(routine, green, true);
      assert.equal((await babysit.act(ORIGIN, "accept", status)).state, "ready");
    } else {
      assert.equal(status.state, reason === "expired" ? "ended" : reason);
      assert.equal(await babysit.act(ORIGIN, "dismiss", status), null);
    }
  }
});

for (const live of [false, true])
  test(`polling retries only a failed local merge save on a ${live ? "live" : "green"} watch`, async (t) => {
    const fixture = savedWatches(t);
    const { fs, sidecar } = fixture;
    const events = [];
    let merges = 0;
    const { open, babysit } = harness({
      ...fixture,
      snapshot: green,
      merge: async () => merges++,
      changed: () => events.push("changed"),
      emit: (name) => events.push(name),
    });
    const routine = await open();
    if (!live) Object.assign(routine, { completedAt: 123, enabled: false, completedReason: "green" });
    if (!live) babysit.snapshotChanged(routine, green, true);
    const { pr, routineId } = babysit.status(ORIGIN);
    const merge = () => babysit.act(ORIGIN, "merge", { routineId, ...pr });
    fs.renameSync(sidecar, sidecar + ".saved");
    fs.mkdirSync(sidecar);
    events.length = 0;
    await assert.rejects(merge(), /GitHub merged the PR/);
    assert.deepEqual(events, ["changed", "babysit:changed"]);
    assert.equal(babysit.status(ORIGIN).state, "merged");
    await assert.rejects(merge(), /PR changed/);
    assert.equal(routine.completedReason, live ? "merged" : "green");
    assert.deepEqual(babysit.completedTrays(), [routine]);
    fs.rmdirSync(sidecar);
    babysit.snapshotChanged(routine, green, true);
    assert.deepEqual(babysit.completedTrays(), []);
    assert.equal(harness(fixture).babysit.status(ORIGIN).state, "merged");
    assert.equal(merges, 1);
  });

test("resume and origin completion cannot start a successor before hand-back finishes", async () => {
  for (const resume of [true, false]) {
    const stop = Promise.withResolvers();
    const { babysit, open, stopped } = harness({ busy: true, stopping: stop.promise });
    const routine = await open();
    const input = { routineId: routine.id };
    const runner = await babysit.runner(routine, { id: "run1" });
    const handBack = babysit.act(ORIGIN, "hand-back", input);
    assert.deepEqual(stopped, [runner.chatId]);
    babysit.observe(runner.chatId, { type: "turn-completed" });
    if (resume) await babysit.act(ORIGIN, "resume", input);
    else babysit.observe(ORIGIN, { type: "turn-completed" });
    assert.deepEqual(babysit.plan(routine), { hold: true });
    assert.equal(babysit.status(ORIGIN).state, "held");
    stop.resolve();
    await handBack;
    assert.ok(babysit.plan(routine).prompt);
  }
});

test("a cancelled pass hands the original update back in the tray even after Resume", async () => {
  const history = [];
  const { babysit, open } = harness({ busy: true, history, reply: "Fixed: stale reply (1234567)" });
  const routine = await open();
  const runner = await babysit.runner(routine, { id: "run1" });
  const input = { routineId: routine.id };
  await babysit.act(ORIGIN, "hand-back", input);
  const event = { summary: "Review comment from @alice: fix the stale state\nCheck failed: unit" };
  history.push({ status: "failed", error: "cancelled", endedAt: 1010, event, chatId: runner.chatId });
  babysit.observe(runner.chatId, { type: "turn-cancelled" });
  const { items } = await babysit.act(ORIGIN, "resume", input);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "left");
  assert.match(items[0].text, /before retrying/);
  assert.ok(items[0].text.endsWith(event.summary));
});

test("a new pass never reuses a runner Chat belonging to a different watch", async () => {
  const { babysit, open, sessions } = harness();
  const routine = await open();
  const first = await babysit.runner(routine, { id: "run1" });
  sessions[3] = { routine: { routineId: "other" } };
  const next = await babysit.runner(routine, { id: "run2" });
  assert.notEqual(next.chatId, first.chatId);
});

test("a completed watch allows manual follow-ups in its runner without reopening automatic passes", async () => {
  const { babysit, open, sessions } = harness();
  const routine = await open();
  const { chatId } = await babysit.runner(routine, { id: "run1" });
  sessions[3] = { routine: { routineId: routine.id } };
  routine.enabled = false;
  routine.completedAt = 100;
  await babysit.beforeChatSend(chatId, { body: "What changed?" });
  await babysit.beforeChatSend(chatId, { body: "Queued follow-up", canStart: () => true, queueReleaseToken: true });
  await assert.rejects(babysit.beforeChatSend(chatId, { context: { kind: "routine-run" } }), { busy: true });
  assert.equal(babysit.resumePolicy(chatId).allowed(), false);
});

test("a send in the origin waits for the runner to become idle and bars new passes during the handoff", async () => {
  const { createTurnHolds } = require("../agents/turn-holds.cjs");
  const turnHolds = createTurnHolds(new Map());
  const active = new Set();
  const stop = Promise.withResolvers();
  const { babysit, open, stopped } = harness({ turnHolds, busy: (id) => active.has(id), stopping: stop.promise });
  const routine = await open();
  const runner = await babysit.runner(routine, { id: "run1" });
  active.add(runner.chatId);
  let started = false;
  const sending = turnHolds.send({ projectPath: "/project", sessionId: 2 }, async () => {
    await babysit.beforeChatSend(ORIGIN);
    assert.equal(active.has(runner.chatId), false);
    started = true;
  });
  assert.deepEqual(stopped, [runner.chatId]);
  assert.deepEqual(babysit.plan(routine), { hold: true });
  await assert.rejects(babysit.beforeChatSend(runner.chatId), { busy: true });
  stop.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started, false);
  active.delete(runner.chatId);
  await sending;
  assert.equal(started, true);
  assert.ok(babysit.plan(routine).prompt);
});

test("a failed stop blocks the owner's send instead of letting both turns work", async () => {
  const stop = Promise.withResolvers();
  const { babysit, open } = harness({ busy: true, stopping: stop.promise });
  await babysit.runner(await open(), { id: "run1" });
  const sending = babysit.beforeChatSend(ORIGIN);
  stop.reject(new Error("could not stop"));
  await assert.rejects(sending, /could not stop/);
});

test("a busy report shows the original PR change in the tray without a runner", async () => {
  const history = [{ status: "acted", summary: "Check failed: unit", endedAt: 42 }];
  const { babysit, open } = harness({ history, angelo: { ...ANGELO, babysitTakeOver: "now" } });
  const plan = babysit.plan(await open());
  assert.equal(plan.whileBusy, true);
  plan.reported();
  const status = babysit.status(ORIGIN);
  assert.equal(status.runnerChatId, null);
  assert.equal(status.items[0].kind, "left");
  assert.match(status.items[0].text, /Check failed: unit/);
});

test("a later hand-back overrides a pending resume and shares the original stop result", async () => {
  for (const failed of [true, false]) {
    const stop = Promise.withResolvers();
    const { babysit, open, stopped } = harness({ busy: true, stopping: stop.promise });
    const routine = await open();
    const input = { routineId: routine.id };
    const runner = await babysit.runner(routine, { id: "run1" });
    const first = babysit.act(ORIGIN, "hand-back", input);
    babysit.observe(ORIGIN, { type: "turn-completed" });
    const second = babysit.act(ORIGIN, "hand-back", input);
    assert.deepEqual(stopped, [runner.chatId]);
    if (failed) {
      stop.reject(new Error("could not stop"));
      await Promise.all([first, second].map((action) => assert.rejects(action, /could not stop/)));
      assert.ok(babysit.plan(routine).prompt);
    } else {
      stop.resolve();
      for (const result of await Promise.all([first, second])) assert.equal(result.state, "held");
      assert.deepEqual(babysit.plan(routine), { hold: true });
    }
  }
});

test("a failed runner association is saved again before the same runner can receive a retry", async (t) => {
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "angelo-save-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "routines.json");
  const sidecar = path.join(dir, "babysit-angelo.json");
  const routines = new Map();
  const { open, babysit, sessions } = harness({ routines, file });
  const routine = await open();
  fs.unlinkSync(sidecar);
  fs.mkdirSync(sidecar);
  await assert.rejects(babysit.runner(routine, { id: "run1" }));
  assert.deepEqual(fs.readdirSync(dir), ["babysit-angelo.json"]);
  sessions[3] = { worktree_id: 1, routine: { routineId: routine.id } };
  fs.rmdirSync(sidecar);
  const runner = await babysit.runner(routine, { id: "run2" });
  assert.equal(runner.chatId, "/project#3");
  assert.equal(harness({ routines, file }).babysit.status(ORIGIN).runnerChatId, runner.chatId);
});

function savedWatches(t) {
  const fs = require("node:fs");
  const path = require("node:path");
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "watch-state-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { fs, path, dir, sidecar: path.join(dir, "babysit-angelo.json"), file: path.join(dir, "routines.json"), routines: new Map() };
}

test("malformed maps and bindings require consent and are backed up before replacement", async (t) => {
  for (const invalid of [
    [],
    { r1: null },
    { r1: { origin: ORIGIN, mode: "angelo", items: [null] } },
    { r1: { origin: ORIGIN, mode: "ask", accepted: "true" } },
  ]) {
    const fixture = savedWatches(t);
    const { sidecar, fs, dir, path } = fixture;
    const routine = await harness(fixture).open();
    const original = JSON.stringify({ routines: invalid });
    fs.writeFileSync(sidecar, original);
    const { babysit } = harness(fixture);
    assert.equal(babysit.status(ORIGIN).state, "asking");
    assert.deepEqual(babysit.plan(routine), { hold: true });
    await babysit.act(ORIGIN, "accept", { routineId: routine.id });
    const copy = fs.readdirSync(dir).find((name) => name.endsWith(".bak"));
    assert.equal(fs.readFileSync(path.join(dir, copy), "utf8"), original);
    assert.ok(harness(fixture).babysit.plan(routine).prompt);
  }
});

test("a runner binding retained after downgrade cannot reopen a retired tray on upgrade", async (t) => {
  const fixture = savedWatches(t);
  const { babysit, open } = harness(fixture);
  const routine = await open();
  await babysit.runner(routine, { id: "run1" });
  Object.assign(routine, { enabled: false, completedAt: 1000, completedReason: "green" });
  babysit.noteStopped(routine, "green");
  delete routine.angelo;
  const reopened = harness({ ...fixture, snapshot: green }).babysit;
  assert.equal(reopened.status(ORIGIN), null);
  assert.deepEqual(reopened.completedTrays(), []);
});

test("a saved dismissal cannot hide a live watch or its pause controls after restart", async (t) => {
  const fixture = savedWatches(t);
  const routine = await harness(fixture).open();
  const entry = { origin: ORIGIN, mode: "angelo", dismissed: true, end: { reason: "closed", at: 42 } };
  fixture.fs.writeFileSync(fixture.sidecar, JSON.stringify({ routines: { [routine.id]: entry } }));
  const { babysit } = harness(fixture);
  for (const enabled of [true, false]) {
    routine.enabled = enabled;
    await assert.rejects(babysit.act(ORIGIN, "dismiss", { routineId: routine.id }), /finished watch/);
    assert.equal(babysit.status(ORIGIN).state, enabled ? "waiting" : "paused");
  }
});

test("a broken entry leaves valid runner history and its pending reset intact", async (t) => {
  const fixture = savedWatches(t);
  const { fs, sidecar } = fixture;
  const routine = await harness(fixture).open();
  const entry = { origin: ORIGIN, runner: "/project#3", mode: "angelo", pendingReset: "saved", items: [{ kind: "fixed", text: "Saved", at: 1 }] };
  fs.writeFileSync(sidecar, JSON.stringify({ routines: { [routine.id]: entry, orphan: null } }));
  const { babysit } = harness(fixture);
  assert.equal(babysit.status(ORIGIN).items[0].text, "Saved");
  Object.assign(routine, { enabled: false, completedAt: 1000, completedReason: "closed" });
  babysit.noteStopped(routine, "closed");
  await babysit.act(ORIGIN, "dismiss", { routineId: routine.id });
  assert.deepEqual(JSON.parse(fs.readFileSync(sidecar, "utf8")).routines[routine.id], { ...entry, end: { reason: "closed", at: 1000 }, dismissed: true });
  assert.equal(harness(fixture).babysit.status(ORIGIN), null);
});

test("a transient read or parse failure cannot overwrite a restored binding", async (t) => {
  for (const failure of ["read", "parse"]) {
    const fixture = savedWatches(t);
    const { sidecar, fs } = fixture;
    const initial = harness(fixture);
    const routine = await initial.open();
    const runner = await initial.babysit.runner(routine, { id: "run" });
    const original = fs.readFileSync(sidecar);
    fs.unlinkSync(sidecar);
    if (failure === "read") fs.mkdirSync(sidecar);
    else fs.writeFileSync(sidecar, "{");
    const { babysit, open } = harness(fixture);
    if (failure === "read") fs.rmdirSync(sidecar);
    fs.writeFileSync(sidecar, original);
    await assert.rejects(babysit.act(ORIGIN, "accept", { routineId: routine.id }), /Cannot read/);
    await assert.rejects(open({ number: 43 }), /Cannot read/);
    assert.deepEqual(babysit.plan(routine), { hold: true });
    assert.deepEqual(fs.readFileSync(sidecar), original);
    assert.equal(harness(fixture).babysit.status(ORIGIN).runnerChatId, runner.chatId);
  }
});

test("a failed consent or dismissal write leaves the watch unchanged and the decision retryable", async (t) => {
  for (const action of ["accept", "decline", "dismiss"]) {
    const fixture = { ...savedWatches(t), angelo: { ...ANGELO, babysitTakeOver: "ask" } };
    const { fs, sidecar } = fixture;
    const { babysit, open } = harness(fixture);
    const routine = await open();
    if (action === "dismiss") {
      Object.assign(routine, { enabled: false, completedAt: 1000, completedReason: "closed" });
      babysit.noteStopped(routine, "closed");
    }
    const before = babysit.status(ORIGIN);
    const decide = () => babysit.act(ORIGIN, action, { routineId: routine.id });
    fs.renameSync(sidecar, sidecar + ".saved");
    fs.mkdirSync(sidecar);
    await assert.rejects(decide());
    assert.deepEqual(babysit.status(ORIGIN), before);
    if (action !== "dismiss") assert.deepEqual(babysit.plan(routine), { hold: true });
    fs.rmdirSync(sidecar);
    fs.renameSync(sidecar + ".saved", sidecar);
    const after = await decide();
    if (action === "accept") {
      assert.equal(after.state, "waiting");
      await assert.rejects(decide(), /no longer waiting/);
    } else assert.equal(after, null);
    assert.deepEqual(harness(fixture).babysit.status(ORIGIN), after);
  }
});

test("only mergeable green snapshots notify, and failed notice writes remain retryable", async (t) => {
  const fixture = savedWatches(t);
  const { fs, sidecar } = fixture;
  const snapshot = { ...green, mergeState: "BLOCKED", reviewDecision: "APPROVED" };
  const { babysit, notices, open } = harness({ ...fixture, snapshot });
  const routine = await open();
  for (const state of ["BLOCKED", "BEHIND", "UNKNOWN", "UNSTABLE"]) {
    snapshot.mergeState = state;
    babysit.snapshotChanged(routine, snapshot, false);
    assert.equal(babysit.status(ORIGIN).state, "waiting");
  }
  assert.equal(notices.length, 0);
  snapshot.mergeState = "HAS_HOOKS";
  fs.renameSync(sidecar, sidecar + ".saved");
  fs.mkdirSync(sidecar);
  assert.throws(() => babysit.snapshotChanged(routine, snapshot, false));
  assert.equal(notices.length, 0);
  fs.rmdirSync(sidecar);
  fs.renameSync(sidecar + ".saved", sidecar);
  babysit.snapshotChanged(routine, snapshot, false);
  babysit.snapshotChanged(routine, snapshot, false);
  assert.equal(notices.length, 1);
  assert.equal(babysit.status(ORIGIN).state, "ready");
});

test("hand-back waits for idle after the provider acknowledges an interrupt", async () => {
  let active = true;
  const checked = Promise.withResolvers();
  let probes = 0;
  const { babysit, open, stopped } = harness({
    busy: (id) => {
      if (id !== "/project#3") return false;
      if (++probes === 2) checked.resolve();
      return active;
    },
  });
  const routine = await open();
  await babysit.runner(routine, { id: "run" });
  const input = { routineId: routine.id };
  let done = false;
  const stop = babysit.act(ORIGIN, "hand-back", input).then((result) => {
    done = true;
    return result;
  });
  await checked.promise;
  await babysit.act(ORIGIN, "resume", input);
  assert.equal(done, false);
  assert.deepEqual(babysit.plan(routine), { hold: true });
  active = false;
  await stop;
  assert.equal(stopped.length, 1);
  assert.ok(babysit.plan(routine).prompt);
});
