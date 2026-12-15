const assert = require("node:assert/strict");
const test = require("node:test");
const { triageTurn, triageModel, MESSAGE_LIMIT } = require("./call-triage.cjs");
const { liveChats, openPullRequests, readBoard } = require("./call-board.cjs");

const CONTEXT = {
  message: "how many PRs are open?",
  spoken: "en",
  projects: [{ path: "/p/milagre", name: "milagre-ade" }],
  tasks: ["t1 | Expand Angelo Board | finished its turn, waiting for you to review it or reply; PR #12 open, checks failing | milagre-ade | claude"],
  board: {
    chats: [{ title: "Fix login", project: "rdfood", status: "needs you: waiting on your approval for Bash" }],
    pullRequests: { total: 1, items: [{ repo: "me/milagre", title: "Expand Angelo Board", status: "PR #12 open, checks failing" }] },
  },
  conversation: ["developer: hi", "you: Hi."],
};

const answering =
  (verdict, seen = []) =>
  async (request) => {
    seen.push(request);
    return JSON.stringify(verdict);
  };

test("the fast model answers from the board when it is sure, and reads the real board to do it", async () => {
  const seen = [];
  const verdict = await triageTurn({
    ...CONTEXT,
    call: answering({ action: "answer", reply: "One PR is open, and its checks are failing.", confidence: 0.9 }, seen),
  });
  assert.deepEqual(verdict, { answer: "One PR is open, and its checks are failing." });
  const { prompt, system } = seen[0];
  assert.match(prompt, /Expand Angelo Board \| finished its turn.*PR #12 open, checks failing/);
  assert.match(prompt, /Fix login \| rdfood \| needs you: waiting on your approval for Bash/);
  assert.match(prompt, /Open pull requests in their Projects, newest first \(1\):\n- me\/milagre \| Expand Angelo Board \| PR #12 open, checks failing/);
  assert.match(prompt, /<message>\nhow many PRs are open\?\n<\/message>/);
  assert.match(system, /tell them in the chat/);
});

test("an answer the fast model isn't sure of keeps the turn on today's path, and a handoff says what happens next", async () => {
  assert.equal(await triageTurn({ ...CONTEXT, call: answering({ action: "answer", reply: "Probably two.", confidence: 0.4 }) }), null);
  const ack = "I'll have the Expand Angelo Board task fix its failing checks and tell you in the chat when it's done.";
  assert.deepEqual(await triageTurn({ ...CONTEXT, message: "fix the failing checks", call: answering({ action: "handoff", reply: ack, confidence: 0.2 }) }), {
    handoff: ack,
  });
  assert.equal(await triageTurn({ ...CONTEXT, call: answering({ action: "handoff", reply: "On it.", confidence: 1 }) }), null, "too short to say what");
});

test("a fast model that is slow, unreadable or missing leaves the turn as it was", async () => {
  let aborted = false;
  const slow = ({ signal }) =>
    new Promise((resolve) =>
      signal.addEventListener("abort", () => {
        aborted = true;
        resolve('{"action":"answer","reply":"Late.","confidence":1}');
      }),
    );
  assert.equal(await triageTurn({ ...CONTEXT, call: slow, timeoutMs: 10 }), null);
  assert.equal(aborted, true, "the slow call is stopped");
  assert.equal(await triageTurn({ ...CONTEXT, call: async () => "not json" }), null);
  assert.equal(
    await triageTurn({
      ...CONTEXT,
      call: async () => {
        throw new Error("401 Unauthorized");
      },
    }),
    null,
  );
  assert.equal(await triageTurn({ ...CONTEXT, call: null }), null);
});

test("each provider's fast model takes the first reply, and providers without one keep today's path", () => {
  assert.deepEqual(triageModel({ provider: "claude", model: "claude-opus-5-5" }), { provider: "claude", model: "claude-haiku-5-5" });
  assert.deepEqual(triageModel({ provider: "codex", model: "gpt-6" }), { provider: "codex", model: "gpt-6-luna" });
  assert.equal(triageModel({ provider: "antigravity" }), null);
  assert.equal(triageModel(null), null);
  assert.deepEqual(triageModel({ provider: "codex", model: "gpt-6.2-sol" }, { claude: true }), { provider: "claude", model: "claude-haiku-5-5" });
  assert.deepEqual(triageModel({ provider: "antigravity" }, { claude: true }), { provider: "claude", model: "claude-haiku-5-5" });
});

test("the board lists running Chats outside Angelo's own, the ones that need the owner first, and open PRs newest first", async () => {
  const sessions = {
    "/p/rdfood#1": { title: "Refactor menu" },
    "/p/rdfood#2": { title: "Fix login" },
    "/p/rdfood#3": { title: "Task chat", orchestrator: { taskId: "t1" } },
    "/p/rdfood#4": { title: "Old", archived: true },
  };
  const runs = { "/p/rdfood#2": { approvals: [{ requestId: "a", title: "Bash" }], answered: {} } };
  const chats = liveChats({ busy: new Set(Object.keys(sessions)), runs, sessionOf: (key) => sessions[key], projectName: () => "rdfood" });
  assert.deepEqual(chats, [
    { title: "Fix login", project: "rdfood", status: "needs you: waiting on your approval for Bash" },
    { title: "Refactor menu", project: "rdfood", status: "working" },
  ]);
  const pulls = openPullRequests({
    items: [
      { url: "u1", repo: "me/a", number: 1, title: "Old", state: "OPEN", updatedAt: "2026-12-01", checks: { state: "pass" }, reviewRequested: true },
      { url: "u2", repo: "me/a", number: 2, title: "New", state: "OPEN", updatedAt: "2026-12-10", checks: { state: "fail" }, authored: true },
      { url: "u3", repo: "me/a", number: 3, title: "Gone", state: "MERGED", updatedAt: "2026-12-11" },
    ],
  });
  assert.deepEqual(pulls, {
    total: 2,
    items: [
      { repo: "me/a", title: "New", status: "PR #2 open, checks failing, theirs" },
      { repo: "me/a", title: "Old", status: "PR #1 open, checks pass, their review is requested" },
    ],
  });
  const slow = await readBoard({
    busy: new Set(),
    sessionOf: () => null,
    projectName: () => "",
    pullRequests: () => new Promise(() => {}),
    withTimeout: () => Promise.reject(new Error("timed out")),
  });
  assert.deepEqual(slow, { chats: [], pullRequests: null }, "PRs that don't come in time never hold back the Chats");
});

test("a board that couldn't be read is unknown, not empty, and can only hand off", async () => {
  const seen = [];
  const sure = answering({ action: "answer", reply: "Nothing is running right now.", confidence: 0.95 }, seen);
  assert.equal(await triageTurn({ ...CONTEXT, board: null, call: sure }), null, "no answer settles the turn from an unread board");
  assert.match(seen[0].prompt, /Other Chats running or waiting on them: not known right now\./);
  assert.match(seen[0].prompt, /Open pull requests: not known right now\./);
  assert.doesNotMatch(seen[0].prompt, /Other Chats running or waiting on them now/);
  assert.match(seen[0].system, /"not known right now" is not empty/);
  const ack = "I'll check what is running in milagre-ade and tell you in the chat.";
  assert.deepEqual(await triageTurn({ ...CONTEXT, board: null, call: answering({ action: "handoff", reply: ack, confidence: 0.3 }) }), { handoff: ack });

  const empty = [];
  await triageTurn({
    ...CONTEXT,
    board: { chats: [], pullRequests: { total: 0, items: [] } },
    call: answering({ action: "answer", reply: "None.", confidence: 1 }, empty),
  });
  assert.match(empty[0].prompt, /Other Chats running or waiting on them now \(title \| Project \| what it is doing\): none\./);
  assert.match(empty[0].prompt, /Open pull requests in their Projects, newest first: none\./);
});

test("a pull request list that failed to read is unknown, while a read with no open PRs is a real zero", () => {
  assert.equal(openPullRequests({ items: [], errors: ["GitHub timed out"] }), null);
  assert.equal(openPullRequests(null), null);
  assert.deepEqual(openPullRequests({ items: [], errors: [] }), { total: 0, items: [] });
});

test("a message longer than the fast model reads whole goes the usual way, never to the fast model", async () => {
  let called = 0;
  const call = async () => {
    called += 1;
    return JSON.stringify({ action: "answer", reply: "Two PRs are open.", confidence: 1 });
  };
  const long = `how many PRs are open? ${"and then ".repeat(MESSAGE_LIMIT / 9)}merge them all`;
  assert.ok(long.length > MESSAGE_LIMIT);
  assert.equal(await triageTurn({ ...CONTEXT, message: long, call }), null);
  assert.equal(called, 0);
  const seen = [];
  await triageTurn({ ...CONTEXT, message: "x".repeat(MESSAGE_LIMIT), call: answering({ action: "answer", reply: "Okay.", confidence: 1 }, seen) });
  assert.match(seen[0].prompt, new RegExp(`<message>\\nx{${MESSAGE_LIMIT}}\\n</message>`), "a message at the limit is read whole");
});
