const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const root = path.resolve(__dirname, "../../../..");
const { createOrchestratorStore } = require(path.join(root, "packages/core/src/orchestrator/store.cjs"));
const { createTaskSweep } = require(path.join(root, "packages/core/src/orchestrator/task-sweep.cjs"));
const { createChatRetirement } = require(path.join(root, "packages/core/src/runtime/chat-lifecycle.cjs"));

for (const outcome of ["reply", "pull-request"]) {
  test(`a resumed ${outcome} task survives a delayed Done sweep`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scout-sweep-state-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const store = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") });
    store.update((state) => ({
      ...state,
      tasks: [
        { id: "local", prompt: "continue my work", state: "started", projectPath: "/personal", sessionId: 1, outcome },
        { id: "mirror", prompt: "remote work", state: "started", projectPath: "/other", sessionId: 2, remoteTaskId: "remote", remoteComputerId: "peer" },
      ],
    }));
    const sessions = { 1: { summary: { lastOutcome: "completed", lastAt: 1 }, orchestrator: { hidden: true } } };
    if (outcome !== "reply") sessions[1].done_at = 1;
    const busy = new Set();
    const archived = [];
    const stoppedTurns = [];
    const background = [];
    const activeRuns = {};
    const noOp = async () => {};
    const retirement = createChatRetirement({
      agents: { closeChat: noOp },
      background: new Set(),
      chats: { runs: activeRuns, cancelLimitResume: noOp },
      scopeStates: { has: () => true },
      track: (work) => {
        const promise = work();
        background.push(promise);
        return promise;
      },
      worktreeSetups: { cancel: noOp },
      terminals: { closeChat: noOp },
      advisorDelivery: () => ({ stop: noOp }),
      advisors: () => ({ stopChat: noOp }),
      linked: () => ({ stop: noOp }),
      routines: () => ({ chatArchived: noOp }),
      chatSecrets: () => null,
      bugReports: () => null,
      stopChat: async (chatId) => stoppedTurns.push(chatId),
    });
    let release;
    const remoteRead = new Promise((resolve) => {
      release = resolve;
    });
    const sweep = createTaskSweep({
      store,
      now: () => 100 * 3600_000,
      ports: {
        doneSettings: () => ({ retentionHours: 24 }),
        busy: () => busy,
        heldState: () => ({ sessions }),
        chatKey: (project, id) => `${project}#${id}`,
        archive: async (project, id) =>
          retirement.retireChat(`${project}#${id}`, {
            mode: "archive",
            edit: async () => {
              archived.push(`${project}#${id}`);
              sessions[id].archived = true;
            },
          }),
        images: { drop: () => {} },
        remote: { enabled: () => true, invoke: () => remoteRead },
        withTimeout: (promise) => promise,
      },
    });
    const sweeping = sweep.sweep();
    activeRuns["/personal#1"] = {};
    busy.add("/personal#1");
    sessions[1] = { ...sessions[1], done_at: undefined, orchestrator: { hidden: true, column: "running" } };
    release({ tasks: [{ id: "remote" }] });
    const removed = await sweeping;
    await Promise.all(background);
    console.log(
      JSON.stringify({
        outcome,
        busy: [...busy],
        column: sessions[1].orchestrator.column,
        archived,
        stoppedTurns,
        removed,
        tasksRemaining: store.read().tasks.map((task) => task.id),
      }),
    );
    assert.deepEqual(stoppedTurns, [], "the resumed turn must not be stopped");
    assert.deepEqual(archived, [], "an active Chat must not be archived");
    assert.ok(
      store.read().tasks.some((task) => task.id === "local"),
      "the resumed task must stay on the board",
    );
  });
}

test("a task resumed while an earlier local archive is pending survives cleanup", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scout-local-sweep-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") });
  store.update((state) => ({
    ...state,
    tasks: [1, 2].map((id) => ({
      id: `local${id}`,
      prompt: "local work",
      state: "started",
      projectPath: "/personal",
      sessionId: id,
      outcome: "reply",
    })),
  }));
  const sessions = Object.fromEntries(
    [1, 2].map((id) => [
      id,
      {
        summary: { lastOutcome: "completed", lastAt: 1 },
        orchestrator: { hidden: true },
      },
    ]),
  );
  const busy = new Set();
  const archived = [];
  let entered;
  const archiveEntered = new Promise((resolve) => {
    entered = resolve;
  });
  let release;
  const holdArchive = new Promise((resolve) => {
    release = resolve;
  });
  const sweep = createTaskSweep({
    store,
    now: () => 100 * 3600_000,
    ports: {
      doneSettings: () => ({ retentionHours: 24 }),
      busy: () => busy,
      heldState: () => ({ sessions }),
      chatKey: (project, id) => `${project}#${id}`,
      archive: async (project, id) => {
        if (id === 1) {
          entered();
          await holdArchive;
        }
        archived.push(`${project}#${id}`);
      },
      images: { drop: () => {} },
      remote: null,
    },
  });
  const sweeping = sweep.sweep();
  await archiveEntered;
  busy.add("/personal#2");
  sessions[2] = { ...sessions[2], orchestrator: { hidden: true, column: "running" } };
  release();
  const removed = await sweeping;
  console.log(JSON.stringify({ scenario: "local-only", busy: [...busy], archived, removed }));
  assert.deepEqual(archived, ["/personal#1"], "the second, resumed Chat must not be archived");
  assert.ok(
    store.read().tasks.some((task) => task.id === "local2"),
    "the resumed task must stay on the board",
  );
});
