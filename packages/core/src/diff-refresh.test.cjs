const assert = require("node:assert/strict");
const test = require("node:test");
const { DiffRefresher } = require("./diff-refresh.cjs");
const { ProjectStates } = require("./project-states.cjs");
const { waitUntil } = require("./agents/test-helpers.cjs");

// Two projects, each with a chat that has a message in worktree 1 and a worktree 2 with no chat.
function projectState(projectPath) {
  return {
    worktrees: { 1: { id: 1, name: "main", path: projectPath, base: "main" }, 2: { id: 2, name: "idle", path: `${projectPath}-idle` } },
    sessions: { 7: { id: 7, worktree_id: 1 } },
    messages: [{ id: 8, session_id: 7, role: "user", body: "hi" }],
  };
}

function harness({ now = () => 0, linkWorktrees = async () => [] } = {}) {
  const reads = [];
  const states = new ProjectStates({ read: async (projectPath) => projectState(projectPath), save: async () => {} });
  const diffs = new DiffRefresher({
    states,
    readDiffStat: async (worktreePath, base) => {
      reads.push({ worktreePath, base });
      return { added: reads.length, removed: 0 };
    },
    update: (projectPath, change) => states.update(projectPath, change),
    scopeStates: {
      get: async (scope) => (scope.startsWith("milagre-link:") ? { sessions: { 3: { worktrees: await linkWorktrees(`${scope}#3`) } } } : states.get(scope)),
    },
    debounceMs: 10,
    now,
  });
  return { diffs, states, reads };
}

test("a burst of agent steps in a chat re-reads its worktree once, in any project", async () => {
  const { diffs, states, reads } = harness();
  await states.get("/b");
  for (const type of ["step-completed", "step-completed", "turn-completed"]) diffs.observe("/b#7", { type });
  diffs.observe("/b#7", { type: "text-delta", text: "x" });
  await waitUntil(() => reads.length === 1);
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.deepEqual(reads, [{ worktreePath: "/b", base: "main" }]);
  assert.deepEqual((await states.get("/b")).worktrees[1].diff, { added: 1, removed: 0 });
});

test("a Link Chat's turn re-reads the member Worktrees it owns, in their own Projects, loading a Project not read yet", async () => {
  const link = "milagre-link:12345678-1234-1234-1234-123456789abc";
  const { diffs, states, reads } = harness({
    linkWorktrees: async (chatId) =>
      chatId === `${link}#3`
        ? [
            { projectPath: "/a", worktreePath: "/a-idle" },
            { projectPath: "/b", worktreePath: "/b" },
            { projectPath: "/c", worktreePath: "/c-gone" },
          ]
        : [],
  });
  await states.get("/a");
  diffs.observe(`${link}#3`, { type: "turn-completed" });
  await waitUntil(() => reads.length === 2);
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.deepEqual(reads.map((read) => read.worktreePath).sort(), ["/a-idle", "/b"]);
  assert.ok((await states.get("/a")).worktrees[2].diff);
  assert.ok((await states.get("/b")).worktrees[1].diff);
});

test("an event for a project not read this run reads nothing", async () => {
  const { diffs, reads } = harness();
  diffs.observe("/never#7", { type: "turn-completed" });
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(reads, []);
});

test("refreshing a project reads every worktree that has a chat", async () => {
  const { diffs, reads } = harness();
  await diffs.refresh("/a");
  assert.deepEqual(
    reads.map((read) => read.worktreePath),
    ["/a"],
  );
});

test("refreshing a project skips the Worktrees whose only Chats are archived or hidden Routine Runs", async () => {
  const reads = [];
  const read = async (projectPath) => ({
    worktrees: {
      1: { id: 1, name: "main", path: projectPath },
      2: { id: 2, name: "old", path: `${projectPath}-old` },
      3: { id: 3, name: "run", path: `${projectPath}-run` },
    },
    sessions: {
      7: { id: 7, worktree_id: 1, summary: { count: 1 } },
      9: { id: 9, worktree_id: 2, archived: true, summary: { count: 4 } },
      10: { id: 10, worktree_id: 3, routine: { routineId: "r", runId: "x", hidden: true }, summary: { count: 2 } },
    },
    messages: [],
  });
  const states = new ProjectStates({ read, save: async () => {} });
  const diffs = new DiffRefresher({
    states,
    readDiffStat: async (worktreePath) => (reads.push(worktreePath), null),
    update: (path, change) => states.update(path, change),
  });
  await diffs.refresh("/a");
  assert.deepEqual(reads, ["/a"]);
  // Named Worktrees are still read, archived Chat or not.
  await diffs.refresh("/a", [2]);
  assert.deepEqual(reads, ["/a", "/a-old"]);
});

test("opening a Chat whose Worktree the last focus left out reads it at once", async () => {
  const reads = [];
  const read = async (projectPath) => ({
    worktrees: { 1: { id: 1, name: "main", path: projectPath }, 3: { id: 3, name: "run", path: `${projectPath}-run` } },
    sessions: {
      7: { id: 7, worktree_id: 1, summary: { count: 1 } },
      10: { id: 10, worktree_id: 3, routine: { routineId: "r", runId: "x", hidden: true }, summary: { count: 2 } },
    },
    messages: [],
  });
  const states = new ProjectStates({ read, save: async () => {} });
  const diffs = new DiffRefresher({
    states,
    readDiffStat: async (worktreePath) => (reads.push(worktreePath), null),
    update: (path, change) => states.update(path, change),
    now: () => 0,
  });
  await states.get("/a");
  diffs.focused("/a");
  await waitUntil(() => reads.length === 1);
  // A Run waiting on an approval shows in the list; opening it right after the focus reads its Worktree.
  await diffs.refreshOpened("/a", 10);
  // The main Worktree was just read by the focus, so opening its Chat waits for the throttle.
  await diffs.refreshOpened("/a", 7);
  assert.deepEqual(reads, ["/a", "/a-run"]);
});

test("focus refreshes only the visible Project, throttled per Project", async () => {
  let clock = 0;
  const { diffs, states, reads } = harness({ now: () => clock });
  await Promise.all([states.get("/a"), states.get("/b")]);
  diffs.focused("/a");
  clock = 4000;
  diffs.focused("/a");
  await waitUntil(() => reads.length === 1);
  diffs.focused("/b");
  await waitUntil(() => reads.length === 2);
  clock = 6000;
  diffs.focused("/a");
  await waitUntil(() => reads.length === 3);

  assert.deepEqual(reads.map((read) => read.worktreePath).sort(), ["/a", "/a", "/b"]);
});

test("a Chat opened reads only its own worktree, throttled per worktree, and a focus read of its Project covers it", async () => {
  let clock = 0;
  const { diffs, states, reads } = harness({ now: () => clock });
  await states.update("/a", (state) => ({ ...state, sessions: { ...state.sessions, 9: { id: 9, worktree_id: 2 } } }));
  diffs.focusedChat("/a#9");
  await waitUntil(() => reads.length === 1);
  assert.deepEqual(reads, [{ worktreePath: "/a-idle", base: undefined }]);
  clock = 4000;
  diffs.focusedChat("/a#9");
  diffs.focusedChat("/a#7");
  await waitUntil(() => reads.length === 2);
  assert.equal(reads[1].worktreePath, "/a");
  clock = 10000;
  diffs.focused("/a");
  await waitUntil(() => reads.length === 3);
  clock = 11000;
  diffs.focusedChat("/a#7");
  diffs.focusedChat("/never#1");
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(reads.length, 3);
  diffs.close();
});

test("concurrent refreshes share four Git slots and close cancels queued reads", async () => {
  const states = new ProjectStates({ read: async (p) => projectState(p), save: async () => {} });
  const releases = [];
  const reads = [];
  let active = 0,
    max = 0,
    updates = 0;
  const diffs = new DiffRefresher({
    states,
    readDiffStat: async (p) => {
      reads.push(p);
      max = Math.max(max, ++active);
      await new Promise((resolve) => releases.push(resolve));
      --active;
      return { added: 1, removed: 0 };
    },
    update: async () => {
      updates++;
    },
  });
  const pending = Array.from({ length: 10 }, (_, i) => diffs.refresh("/" + i));
  await waitUntil(() => reads.length >= 4);
  assert.equal(reads.length, 4);
  assert.equal(max, 4);
  diffs.close();
  releases.forEach((resolve) => resolve());
  await Promise.all(pending);
  assert.equal(reads.length, 4);
  assert.equal(updates, 0);
});

test("only steps that can change files schedule a read", async () => {
  const { diffs, states, reads } = harness();
  await states.get("/a");
  const step = (id, kind) => {
    diffs.observe("/a#7", { type: "step-started", step: { id, kind } });
    diffs.observe("/a#7", { type: "step-completed", id });
  };
  for (const kind of ["read", "search", "thinking", "setup", "image"]) step(`s-${kind}`, kind);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(reads, []);
  const writers = ["edit", "shell", "other"];
  for (const [index, kind] of writers.entries()) {
    step(`f-${kind}`, kind);
    await waitUntil(() => reads.length === index + 1);
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  assert.equal(reads.length, 3);
  diffs.close();
});

test("a step completed without a recorded start still refreshes, and a turn end drops the kinds", async () => {
  const { diffs, states, reads } = harness();
  await states.get("/a");
  diffs.observe("/a#7", { type: "step-started", step: { id: "x", kind: "read" } });
  diffs.observe("/a#7", { type: "turn-completed" });
  await waitUntil(() => reads.length === 1);
  diffs.observe("/a#7", { type: "step-completed", id: "x" });
  await waitUntil(() => reads.length === 2);
  diffs.close();
});

test("a sweep reads one Worktree at a time behind other reads, and skips one read since it was asked for", async () => {
  const started = [];
  const finish = new Map();
  const states = new ProjectStates({
    read: async (projectPath) => ({
      worktrees: Object.fromEntries([1, 2, 3].map((id) => [id, { id, name: `w${id}`, path: `${projectPath}-${id}` }])),
      sessions: Object.fromEntries([1, 2, 3].map((id) => [id, { id, worktree_id: id, summary: { count: 1 } }])),
      messages: [],
    }),
    save: async () => {},
  });
  const diffs = new DiffRefresher({
    states,
    readDiffStat: (worktreePath) => {
      started.push(worktreePath);
      return new Promise((resolve) => finish.set(worktreePath, () => resolve({ added: 1, removed: 0 })));
    },
    update: (path, change) => states.update(path, change),
  });
  await states.get("/a");
  const swept = diffs.sweep("/a");
  await waitUntil(() => started.length === 1);
  const refreshed = diffs.refresh("/a", [3]);
  await waitUntil(() => started.length === 2);
  assert.deepEqual(started, ["/a-1", "/a-3"]);
  finish.get("/a-1")();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(started.length, 2);
  finish.get("/a-3")();
  await refreshed;
  await waitUntil(() => started.length === 3);
  finish.get("/a-2")();
  await swept;
  assert.deepEqual(started, ["/a-1", "/a-3", "/a-2"]);
  assert.deepEqual((await states.get("/a")).worktrees[2].diff, { added: 1, removed: 0 });
});
