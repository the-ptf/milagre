const assert = require("node:assert/strict");
const test = require("node:test");
const { chatStatus, createTaskStatuses } = require("./task-status.cjs");

test("a task Chat's status says what it needs from the owner first", () => {
  const session = { orchestrator: {} };
  const run = {
    approvals: [{ requestId: "a", tool: "Bash", title: "Run npm publish" }],
    questions: [{ requestId: "q", questions: [{ question: "Which theme?" }] }],
  };
  assert.equal(chatStatus(session, run, true), "needs you: waiting on your approval for Run npm publish");
  assert.equal(chatStatus(session, { ...run, answered: { a: true } }, true), "needs you: asking Which theme?");
  assert.equal(chatStatus({ orchestrator: { blocked: { reason: "no git remote" } } }, null, false), "needs you: blocked, no git remote");
  assert.equal(chatStatus(session, {}, false), "working");
  assert.equal(chatStatus({ done_at: 5 }, null, false), "done");
  assert.equal(chatStatus(session, null, false), "finished its turn, waiting for you to review it or reply");
  assert.equal(chatStatus(undefined, null, false), null);
});

test("another computer's tasks get the status it reports, or say it's unknown", async () => {
  const tasks = [
    { id: "here", projectPath: "/p", sessionId: 1, remoteTaskId: null },
    { id: "santo", remoteTaskId: "r1", remoteComputerId: "c1", computer: "Santo" },
    { id: "mbp", remoteTaskId: "r2", remoteComputerId: "c2", computer: "mbp" },
  ];
  const statuses = createTaskStatuses({
    store: { read: () => ({ tasks }) },
    ports: {
      taskStatus: () => "working",
      withTimeout: (promise) => promise,
      remote: { invoke: async (id) => (id === "c1" ? { r1: "needs you: blocked, no remote" } : Promise.reject(new Error("offline"))) },
    },
  });
  assert.deepEqual(Object.fromEntries(await statuses.forTasks(tasks)), {
    here: "working",
    santo: "needs you: blocked, no remote",
    mbp: "runs on mbp, status unknown",
  });
  assert.deepEqual(await statuses.here(), { here: "working" });
});

test("statuses skip offline computers and ask the others while GitHub answers", async () => {
  const tasks = [
    { id: "here", projectPath: "/p", sessionId: 1, remoteTaskId: null },
    { id: "santo", remoteTaskId: "r1", remoteComputerId: "c1", computer: "Santo" },
    { id: "mbp", remoteTaskId: "r2", remoteComputerId: "c2", computer: "mbp" },
  ];
  const asked = [];
  let answerGitHub;
  const statuses = createTaskStatuses({
    store: { read: () => ({ tasks }) },
    ports: {
      taskStatus: () => "working",
      taskPullRequests: () => ["https://github.com/o/r/pull/1"],
      pullRequests: () => new Promise((resolve) => (answerGitHub = resolve)),
      withTimeout: (promise) => promise,
      remote: {
        list: () => [
          { id: "c1", name: "Santo", online: true },
          { id: "c2", name: "mbp", online: false },
        ],
        invoke: async (id) => (asked.push(id), { r1: "working" }),
      },
    },
  });
  const pending = statuses.forTasks(tasks);
  await new Promise(setImmediate);
  assert.deepEqual(asked, ["c1"]);
  answerGitHub([]);
  assert.deepEqual(Object.fromEntries(await pending), { here: "working", santo: "working", mbp: "runs on mbp, status unknown" });
});

test("a task's status says where each of its PRs stands", async () => {
  const pr = (number, extra) => ({ url: `https://github.com/o/r/pull/${number}`, number, state: "OPEN", checks: { state: "none" }, ...extra });
  const pullRequests = new Map(
    [
      pr(1, { state: "MERGED" }),
      pr(2, { checks: { state: "fail" }, mergeable: "CONFLICTING" }),
      pr(3, { checks: { state: "pass" }, reviewDecision: "APPROVED" }),
      pr(4, { state: "CLOSED" }),
    ].map((item) => [item.url, item]),
  );
  const session = (...numbers) => ({ orchestrator: {}, summary: { pullRequests: numbers.map((n) => `https://github.com/o/r/pull/${n}`) } });
  const waiting = "finished its turn, waiting for you to review it or reply";
  assert.equal(chatStatus(session(1), null, false, pullRequests), "done; PR #1 merged");
  assert.equal(chatStatus(session(1), {}, false, pullRequests), "working; PR #1 merged");
  assert.equal(chatStatus(session(1, 3), null, false, pullRequests), `${waiting}; PR #1 merged; PR #3 open, checks pass, approved`);
  assert.equal(chatStatus(session(1, 4), null, false, pullRequests), `${waiting}; PR #1 merged; PR #4 closed without merging`);
  assert.equal(
    chatStatus(session(2, 3), null, false, pullRequests),
    `${waiting}; PR #2 open, checks failing, has merge conflicts; PR #3 open, checks pass, approved`,
  );
  assert.equal(chatStatus(session(4, 9), null, false, pullRequests), `${waiting}; PR #4 closed without merging; PR #9`);
  assert.equal(chatStatus(session(1), null, false), `${waiting}; PR #1`);

  const statuses = createTaskStatuses({
    store: { read: () => ({ tasks: [] }) },
    ports: {
      taskStatus: (_task, known) => chatStatus(session(3), null, false, known),
      taskPullRequests: () => ["https://github.com/o/r/pull/3"],
      pullRequests: async (urls) => urls.map((url) => pullRequests.get(url)),
      withTimeout: (promise) => promise,
    },
  });
  assert.deepEqual(Object.fromEntries(await statuses.forTasks([{ id: "t", projectPath: "/p", sessionId: 1 }])), {
    t: `${waiting}; PR #3 open, checks pass, approved`,
  });
});
