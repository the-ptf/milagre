const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createOrchestratorStore } = require("./store.cjs");
const { createTaskSweep } = require("./task-sweep.cjs");

const HOUR = 60 * 60 * 1000;
const NOW = 100 * HOUR;

function setup(
  t,
  {
    tasks,
    sessions = {},
    held = ["/p/a"],
    busy = [],
    retentionHours = 24,
    remoteTasks = {},
    remoteInvoke,
    prs,
    kept = [],
    onRead = () => {},
    onMark = () => {},
  },
) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-task-sweep-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createOrchestratorStore({ file: path.join(dir, "orchestrator.json") });
  store.update((current) => ({ ...current, tasks: tasks.map((task) => ({ prompt: "do it", state: "started", projectPath: "/p/a", ...task })) }));
  const archived = [];
  const dropped = [];
  const marked = [];
  const sweep = createTaskSweep({
    store,
    now: () => NOW,
    ports: {
      doneSettings: () => ({ retentionHours }),
      busy: () => new Set(busy),
      heldState: (projectPath) => (held.includes(projectPath) ? { sessions } : undefined),
      chatKey: (projectPath, sessionId) => `${projectPath}#${sessionId}`,
      archive: async (projectPath, sessionId) => archived.push(`${projectPath}#${sessionId}`),
      images: { drop: (id) => dropped.push(id) },
      ...(prs && {
        pullRequests: async (urls) => {
          onRead(urls);
          return prs.filter((pr) => urls.includes(pr.url));
        },
        pullRequestUrls: (session) => session?.summary?.pullRequests ?? [],
        workMerged: async (_projectPath, sessionId, heads) => !kept.includes(sessionId) && heads.length > 0,
        markDone: async (projectPath, sessionId, doneAt) => {
          onMark(sessionId);
          marked.push([`${projectPath}#${sessionId}`, doneAt]);
          sessions[sessionId] = { ...sessions[sessionId], done_at: doneAt };
        },
      }),
      remote: {
        enabled: () => true,
        invoke:
          remoteInvoke ??
          (async (computerId, method) => {
            assert.equal(method, "orchestrator:read");
            if (!(computerId in remoteTasks)) throw new Error("offline");
            return { tasks: remoteTasks[computerId].map((id) => ({ id })) };
          }),
      },
      withTimeout: (promise) => promise,
    },
  });
  const left = () => store.read().tasks.map((task) => task.id);
  return { sweep, store, archived, dropped, marked, left };
}

const finished = (lastAt) => ({ summary: { lastOutcome: "completed", lastAt }, orchestrator: { hidden: true } });

test("tasks leave the board on the sidebar's Done clock, and their hidden Chats are archived; idle tasks still owing a PR stay", async (t) => {
  const { sweep, archived, dropped, left } = setup(t, {
    tasks: [
      { id: "marked", sessionId: 1 },
      { id: "fresh-mark", sessionId: 2 },
      { id: "idle-hidden", sessionId: 3, outcome: "reply" },
      { id: "idle-shown", sessionId: 4, outcome: "reply" },
      { id: "working", sessionId: 5, outcome: "reply" },
      { id: "needs-pr", sessionId: 8, outcome: "pull-request" },
      { id: "archived", sessionId: 6 },
      { id: "deleted", sessionId: 7 },
      { id: "routing", state: "routing", sessionId: null, projectPath: null },
      { id: "unloaded", sessionId: 1, projectPath: "/p/b" },
    ],
    sessions: {
      1: { done_at: NOW - 24 * HOUR, orchestrator: { hidden: true } },
      2: { done_at: NOW - HOUR, orchestrator: { hidden: true } },
      3: finished(NOW - 25 * HOUR),
      4: { ...finished(NOW - 25 * HOUR), orchestrator: { hidden: false } },
      5: finished(NOW - 25 * HOUR),
      6: { archived: true },
      8: finished(NOW - 25 * HOUR),
    },
    busy: ["/p/a#5"],
  });
  assert.deepEqual((await sweep.sweep()).sort(), ["archived", "deleted", "idle-hidden", "idle-shown", "marked"]);
  assert.deepEqual(left(), ["fresh-mark", "working", "needs-pr", "routing", "unloaded"]);
  assert.deepEqual(archived, ["/p/a#3"], "only the hidden idle Chat is archived here; the Done sweep archives marked ones");
  assert.deepEqual(dropped.sort(), ["archived", "deleted", "idle-hidden", "idle-shown", "marked"]);
});

test("Never keeps Done tasks but still drops ones whose Chat is gone", async (t) => {
  const { sweep, left } = setup(t, {
    retentionHours: 0,
    tasks: [
      { id: "marked", sessionId: 1 },
      { id: "archived", sessionId: 2 },
    ],
    sessions: { 1: { done_at: 1 }, 2: { archived: true } },
  });
  assert.deepEqual(await sweep.sweep(), ["archived"]);
  assert.deepEqual(left(), ["marked"]);
});

test("a task placed on another computer leaves once that computer's board dropped it, and stays while it's offline", async (t) => {
  const { sweep, left } = setup(t, {
    tasks: [
      { id: "kept", remoteComputerId: "studio", remoteTaskId: "r1", sessionId: 3 },
      { id: "swept", remoteComputerId: "studio", remoteTaskId: "r2", sessionId: 4 },
      { id: "offline", remoteComputerId: "mbp", remoteTaskId: "r3", sessionId: 5 },
    ],
    remoteTasks: { studio: ["r1"] },
  });
  assert.deepEqual(await sweep.sweep(), ["swept"]);
  assert.deepEqual(left(), ["kept", "offline"]);
});

test("a paired computer's retry and exhaustion notice reach the original task once", async (t) => {
  const error = "All available Claude accounts have reached their usage limit.";
  let remote = { id: "r1", state: "started", sessionId: 4, accountId: "team" };
  const { sweep, store } = setup(t, {
    tasks: [{ id: "mirror", remoteComputerId: "studio", remoteTaskId: "r1", sessionId: 3, accountId: "personal" }],
    remoteInvoke: async () => ({ tasks: [remote] }),
  });
  await sweep.sweep();
  assert.equal(store.task("mirror").sessionId, 4);
  assert.equal(store.task("mirror").accountId, "team");
  remote = { ...remote, state: "failed" };
  await sweep.sweep();
  assert.equal(store.task("mirror").state, "failed");
  remote = { ...remote, state: "started" };
  await sweep.sweep();
  assert.equal(store.task("mirror").state, "started");
  remote = { ...remote, error, limit: { provider: "claude", resetsAt: null } };
  await sweep.sweep();
  await sweep.sweep();
  assert.equal(store.task("mirror").error, error);
  assert.deepEqual(
    store.read().messages.map(({ taskId, kind, text }) => ({ taskId, kind, text })),
    [{ taskId: "mirror", kind: "failed", text: error }],
  );
});

test("a remote port that throws synchronously (daemon not fully wired yet) doesn't skip the local Done sweep", async (t) => {
  const { sweep, left } = setup(t, {
    retentionHours: 0,
    tasks: [
      { id: "archived", sessionId: 1 },
      { id: "mirror", remoteComputerId: "studio", remoteTaskId: "r1", sessionId: 2 },
    ],
    sessions: { 1: { archived: true } },
    remoteInvoke: () => {
      throw new ReferenceError("Cannot access 'computers' before initialization");
    },
  });
  assert.deepEqual(await sweep.sweep(), ["archived"]);
  assert.deepEqual(left(), ["mirror"]);
});

const pr = (number, state, extra = {}) => ({ url: `https://github.com/o/r/pull/${number}`, state, headRefOid: `${number}`.padStart(40, "0"), ...extra });
const withPrs = (...numbers) => ({
  summary: { lastOutcome: "completed", lastAt: NOW - HOUR, pullRequests: numbers.map((number) => `https://github.com/o/r/pull/${number}`) },
  orchestrator: { hidden: true },
});

test("a task whose PRs all merged moves its Chat to Done, dated at the merge, and leaves once the Done retention passed", async (t) => {
  const mergedAt = new Date(NOW - 30 * HOUR).toISOString();
  const { sweep, marked, left, store } = setup(t, {
    tasks: [
      { id: "old-merge", sessionId: 1, outcome: "merged" },
      { id: "new-merge", sessionId: 2, outcome: "pull-request" },
      { id: "open", sessionId: 3, outcome: "merged" },
      { id: "one-open", sessionId: 4, outcome: "merged" },
      { id: "unread", sessionId: 5, outcome: "merged" },
      { id: "unmerged-work", sessionId: 6, outcome: "merged" },
      { id: "running", sessionId: 7, outcome: "merged" },
      { id: "placed", sessionId: 8, outcome: "merged" },
      { id: "closed", sessionId: 9, outcome: "merged" },
    ],
    sessions: {
      1: withPrs(1),
      2: withPrs(2),
      3: withPrs(3),
      4: withPrs(4, 40),
      5: withPrs(5),
      6: withPrs(6),
      7: withPrs(7),
      8: { ...withPrs(8), orchestrator: { hidden: true, column: "review" } },
      9: withPrs(9),
    },
    prs: [
      pr(1, "MERGED", { mergedAt }),
      pr(2, "MERGED", { mergedAt: new Date(NOW - HOUR).toISOString() }),
      pr(3, "OPEN"),
      pr(4, "MERGED"),
      pr(40, "OPEN"),
      pr(6, "MERGED"),
      pr(7, "MERGED"),
      pr(8, "MERGED"),
      pr(9, "CLOSED"),
    ],
    kept: [6],
    busy: ["/p/a#7"],
  });
  assert.deepEqual(await sweep.sweep(), ["old-merge"]);
  assert.deepEqual(marked, [
    ["/p/a#1", NOW - 30 * HOUR],
    ["/p/a#2", NOW - HOUR],
  ]);
  assert.deepEqual(left(), ["new-merge", "open", "one-open", "unread", "unmerged-work", "running", "placed", "closed"]);
  assert.deepEqual(store.task("new-merge").mergedDone, ["https://github.com/o/r/pull/2"]);
});

test("a merged task's Chat the owner reopened stays open until another of its PRs merges", async (t) => {
  const prs = [pr(1, "MERGED")];
  const { sweep, marked, store } = setup(t, {
    tasks: [{ id: "reopened", sessionId: 1, outcome: "merged", mergedDone: ["https://github.com/o/r/pull/1"] }],
    sessions: { 1: withPrs(1, 2) },
    prs,
  });
  prs.push(pr(2, "OPEN"));
  await sweep.sweep();
  assert.deepEqual(marked, []);
  prs[1] = pr(2, "MERGED");
  await sweep.sweep();
  assert.deepEqual(marked, [["/p/a#1", NOW]]);
  assert.deepEqual(store.task("reopened").mergedDone, ["https://github.com/o/r/pull/1", "https://github.com/o/r/pull/2"]);
});

test("a merged task stays open while its last turn failed, background work runs or waits for approval, or a Subchat Done would take along is busy or didn't complete", async (t) => {
  const advisor = { id: "adv", source: "milagre-advisor", status: "running", startedAt: 1 };
  const { sweep, marked } = setup(t, {
    tasks: [
      { id: "failed", sessionId: 1, outcome: "merged" },
      { id: "background", sessionId: 2, outcome: "merged" },
      { id: "busy-subchat", sessionId: 3, outcome: "merged" },
      { id: "idle-subchat", sessionId: 5, outcome: "merged" },
      { id: "advisor-asks", sessionId: 7, outcome: "merged" },
      { id: "cancelled-subchat", sessionId: 8, outcome: "merged" },
    ],
    sessions: {
      1: { ...withPrs(1), summary: { ...withPrs(1).summary, lastOutcome: "failed" } },
      2: { ...withPrs(2), subagents: [advisor] },
      3: { id: 3, ...withPrs(3) },
      4: { id: 4, parent: 3, summary: { lastOutcome: "completed" } },
      5: { id: 5, ...withPrs(5) },
      6: { id: 6, parent: 5, summary: { lastOutcome: "completed" } },
      7: { ...withPrs(7), subagents: [{ ...advisor, approvals: [{ id: "a1", stepId: "s1", tool: "Bash" }] }] },
      8: { id: 8, ...withPrs(8) },
      9: { id: 9, parent: 8, summary: { lastOutcome: "cancelled" } },
    },
    prs: [pr(1, "MERGED"), pr(2, "MERGED"), pr(3, "MERGED"), pr(5, "MERGED"), pr(7, "MERGED"), pr(8, "MERGED")],
    busy: ["/p/a#4"],
  });
  await sweep.sweep();
  assert.deepEqual(
    marked.map(([key]) => key),
    ["/p/a#5"],
  );
});

test("a task dismissed while its PRs were read is left alone", async (t) => {
  const prs = [pr(1, "MERGED")];
  let read = () => {};
  const { sweep, marked, store } = setup(t, { tasks: [{ id: "gone", sessionId: 1, outcome: "merged" }], sessions: { 1: withPrs(1) }, prs });
  const reading = new Promise((resolve) => (read = resolve));
  const original = prs.filter;
  prs.filter = (...args) => {
    store.update((current) => ({ ...current, tasks: [] }));
    read();
    return original.apply(prs, args);
  };
  await Promise.all([sweep.sweep(), reading]);
  assert.deepEqual(marked, []);
});

test("a PR recorded while the merged ones were read keeps the Chat open", async (t) => {
  const prs = [pr(1, "MERGED")];
  const sessions = { 1: withPrs(1) };
  const { sweep, marked } = setup(t, {
    tasks: [{ id: "new-pr", sessionId: 1, outcome: "merged" }],
    sessions,
    prs,
    onRead: () => {
      sessions[1] = withPrs(1, 2);
    },
  });
  await sweep.sweep();
  assert.deepEqual(marked, []);
});

test("the merge is acknowledged before the Chat moves to Done, and taken back when the move fails", async (t) => {
  const seen = [];
  let fail = true;
  const holder = {};
  const { sweep, marked } = (holder.fx = setup(t, {
    tasks: [{ id: "t", sessionId: 1, outcome: "merged" }],
    sessions: { 1: withPrs(1) },
    prs: [pr(1, "MERGED")],
    onMark: () => {
      seen.push(holder.fx.store.task("t").mergedDone);
      if (fail) throw new Error("disk full");
    },
  }));
  await sweep.sweep();
  assert.deepEqual(marked, []);
  assert.deepEqual(holder.fx.store.task("t").mergedDone, []);
  fail = false;
  await sweep.sweep();
  assert.deepEqual(seen, [["https://github.com/o/r/pull/1"], ["https://github.com/o/r/pull/1"]]);
  assert.deepEqual(
    marked.map(([key]) => key),
    ["/p/a#1"],
  );
});

test("a reopened task with hundreds of merged PRs remembers every one of them", async (t) => {
  const numbers = Array.from({ length: 501 }, (_, index) => index + 1);
  const urls = numbers.map((number) => `https://github.com/o/r/pull/${number}`);
  const { sweep, marked, store } = setup(t, {
    tasks: [{ id: "many", sessionId: 1, outcome: "merged", mergedDone: urls }],
    sessions: { 1: withPrs(...numbers) },
    prs: numbers.map((number) => pr(number, "MERGED")),
  });
  assert.equal(store.task("many").mergedDone.length, 501);
  await sweep.sweep();
  assert.deepEqual(marked, []);
});

test("a Done move that took effect before its save failed keeps the merge acknowledged", async (t) => {
  const sessions = { 1: withPrs(1) };
  const { sweep, store } = setup(t, {
    tasks: [{ id: "t", sessionId: 1, outcome: "merged" }],
    sessions,
    prs: [pr(1, "MERGED")],
    onMark: () => {
      sessions[1] = { ...sessions[1], done_at: NOW };
      throw new Error("couldn't save");
    },
  });
  await sweep.sweep();
  assert.deepEqual(store.task("t").mergedDone, ["https://github.com/o/r/pull/1"]);
});

test("PRs are read in batches GitHub's lookup takes, so a merge past the first 60 still counts", async (t) => {
  const numbers = Array.from({ length: 70 }, (_, index) => index + 1);
  const batches = [];
  const { sweep, marked } = setup(t, {
    tasks: numbers.map((number) => ({ id: `t${number}`, sessionId: number, outcome: "merged" })),
    sessions: Object.fromEntries(numbers.map((number) => [number, withPrs(number)])),
    prs: numbers.map((number) => pr(number, number === 70 ? "MERGED" : "OPEN")),
    onRead: (urls) => batches.push(urls.length),
  });
  await sweep.sweep();
  assert.deepEqual(batches, [60, 10]);
  assert.deepEqual(
    marked.map(([key]) => key),
    ["/p/a#70"],
  );
});
