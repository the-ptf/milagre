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
  assert.deepEqual(statuses.here(), { here: "working" });
});
