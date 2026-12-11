const assert = require("node:assert/strict");
const test = require("node:test");
const { retireRunWorktree, moveRefused, restorable } = require("./run-worktree.cjs");

const PROJECT = "/code/app";
const RUN_CHAT = `${PROJECT}#4`;

// A Project with its folder (1) and a Run's Worktree (7) holding the Run's Chat (4) and an empty one (5).
function project(over = {}) {
  return {
    worktrees: {
      1: { id: 1, path: PROJECT, name: "main" },
      7: { id: 7, path: "/worktrees/chat-ab12", name: "chat-ab12", base: "origin/main" },
    },
    sessions: {
      3: { id: 3, worktree_id: 1, summary: { count: 2 } },
      4: { id: 4, worktree_id: 7, summary: { count: 3 }, routine: { routineId: "r1", runId: "run1", hidden: true } },
      5: { id: 5, worktree_id: 7 },
    },
    messages: [],
    ...over,
  };
}

function harness({
  state = project(),
  status = { removable: true, uncommitted: 0, unpushed: 0, branch: "milagre/chat-ab12" },
  hasRemote = false,
  pr = { known: true, open: false },
  removeError,
  moved,
  busy = [],
  onStatus = () => {},
  onClose = () => {},
} = {}) {
  const calls = { closed: [], retired: [], moves: [], removed: [], prChecks: 0, held: [], released: [] };
  const deps = {
    projectPath: PROJECT,
    worktreeId: 7,
    chatIds: [RUN_CHAT],
    state: async () => state,
    busy: (chatKey) => busy.includes(chatKey),
    status: async () => {
      onStatus();
      return status;
    },
    hasRemote: async () => hasRemote,
    openPullRequest: async () => {
      calls.prChecks += 1;
      return pr;
    },
    closeChat: async (chatKey) => {
      calls.closed.push(chatKey);
      onClose(chatKey);
    },
    hold: (chatKeys) => {
      calls.held.push(chatKeys);
      return () => calls.released.push(calls.retired.length);
    },
    retireChat: async (chatKey) => calls.retired.push({ chatKey, afterRemoval: calls.removed.length > 0 }),
    moveChats: async (projectPath, ids, change) => {
      calls.moves.push({ projectPath, ids, change });
      if (moved !== undefined) return moved;
      return change.restore ? {} : { 4: { worktree_id: 7, archived: undefined }, 5: { worktree_id: 7, archived: undefined } };
    },
    remove: async (worktree) => {
      if (removeError) throw removeError;
      calls.removed.push(worktree.path);
    },
  };
  return { calls, run: () => retireRunWorktree(deps) };
}

test("a Run's clean Worktree goes, after its Chat is closed and moved, archived, to the Project folder, and then the Chat is retired", async () => {
  const { calls, run } = harness();
  assert.deepEqual(await run(), { removed: true });
  assert.deepEqual(calls.closed, [RUN_CHAT]);
  assert.deepEqual(calls.moves, [
    {
      projectPath: PROJECT,
      ids: [4],
      change: {
        worktreeId: 1,
        formerWorktree: { path: "/worktrees/chat-ab12", name: "chat-ab12", branch: "milagre/chat-ab12" },
        archive: [5],
        expect: { 4: { worktree_id: 7, archived: false }, 5: { worktree_id: 7, archived: false } },
        busy: calls.moves[0].change.busy,
      },
    },
  ]);
  assert.deepEqual(calls.removed, ["/worktrees/chat-ab12"]);
  assert.deepEqual(calls.retired, [{ chatKey: RUN_CHAT, afterRemoval: true }]);
  assert.equal(calls.prChecks, 0);
});

test("a Worktree with changes, commits nowhere else, or an open PR is kept, and nothing is touched", async () => {
  const cases = [
    [{ status: { removable: false, uncommitted: 2, unpushed: 0, branch: "b" } }, "it has uncommitted changes"],
    [{ status: { removable: false, uncommitted: 0, unpushed: 1, branch: "b" } }, "it has commits on neither its base nor its upstream"],
    [{ status: null }, "it has commits on neither its base nor its upstream"],
    [{ hasRemote: true, pr: { known: true, open: true } }, "its branch has an open pull request"],
    [{ hasRemote: true, pr: { known: false, open: false } }, "its pull requests couldn't be checked"],
  ];
  for (const [over, reason] of cases) {
    const { calls, run } = harness(over);
    assert.deepEqual(await run(), { removed: false, reason }, reason);
    assert.deepEqual([calls.closed, calls.retired, calls.moves, calls.removed], [[], [], [], []], reason);
  }
});

test("a branch with a remote is checked for PRs even without a tracking upstream", async () => {
  const { calls, run } = harness({ hasRemote: true, pr: { known: true, open: false } });
  assert.deepEqual(await run(), { removed: true });
  assert.equal(calls.prChecks, 1);
});

test("a running Chat, a kept Run Chat or another Chat in use keeps the Worktree", async () => {
  const kept = project();
  kept.sessions[4].routine.hidden = false;
  const other = project();
  other.sessions[6] = { id: 6, worktree_id: 7, summary: { count: 1 } };
  const archivedOther = project();
  archivedOther.sessions[6] = { id: 6, worktree_id: 7, summary: { count: 1 }, archived: true };
  assert.deepEqual(await harness({ busy: [RUN_CHAT] }).run(), { removed: false, reason: "a Chat there is running" });
  assert.deepEqual(await harness({ state: kept }).run(), { removed: false, reason: "the Run's Chat was kept" });
  assert.deepEqual(await harness({ state: other }).run(), { removed: false, reason: "another Chat uses the Worktree" });
  // An archived Chat with messages there leaves with the Worktree, kept like the Run's.
  const archived = harness({ state: archivedOther });
  assert.deepEqual(await archived.run(), { removed: true });
  assert.deepEqual(archived.calls.moves[0].ids, [4, 6]);
});

test("only a Worktree Milagre made for the Run goes", async () => {
  const noBase = project();
  delete noBase.worktrees[7].base;
  const shared = project();
  shared.worktrees[7].sharedChat = "link#1";
  const folder = project();
  folder.worktrees[7].path = PROJECT;
  for (const state of [noBase, shared, folder])
    assert.deepEqual(await harness({ state }).run(), { removed: false, reason: "Milagre didn't make this Worktree for the Run" });
  assert.deepEqual(await harness({ state: project({ worktrees: {} }) }).run(), { removed: false, reason: "the Worktree is gone" });
});

test("a removal that fails moves the Chats back as they were, not retired, and keeps the Worktree", async () => {
  const { calls, run } = harness({ removeError: new Error("Worktree changed after it was checked") });
  assert.deepEqual(await run(), { removed: false, reason: "Worktree changed after it was checked" });
  assert.equal(calls.moves.length, 2);
  assert.deepEqual(calls.moves[1].change, { restore: { 4: { worktree_id: 7, archived: undefined }, 5: { worktree_id: 7, archived: undefined } } });
  assert.deepEqual(calls.moves[1].ids, [4, 5]);
  assert.deepEqual(calls.retired, []);
});

test("a Chat reopened, moved or archived while the Worktree was checked keeps the Worktree, and nothing is retired", async () => {
  const { calls, run } = harness({ moved: null });
  assert.deepEqual(await run(), { removed: false, reason: "a Chat there changed while it was checked" });
  assert.deepEqual(calls.removed, []);
  assert.deepEqual(calls.retired, []);
});

test("the move is refused, in the same state update, when a checked Chat started running, changed, or a new Chat joined the Worktree", () => {
  const state = project();
  const expect = { 4: { worktree_id: 7, archived: false }, 5: { worktree_id: 7, archived: false } };
  assert.equal(moveRefused(state, [4, 5], expect), false);
  assert.equal(
    moveRefused(state, [4, 5], expect, (id) => id === 4),
    true,
    "a Chat that started running",
  );
  assert.equal(moveRefused({ ...state, sessions: { ...state.sessions, 4: { ...state.sessions[4], archived: true } } }, [4, 5], expect), true);
  assert.equal(moveRefused({ ...state, sessions: { ...state.sessions, 9: { id: 9, worktree_id: 7 } } }, [4, 5], expect), true, "a new Chat there");
  const withArchived = { ...state, sessions: { ...state.sessions, 6: { id: 6, worktree_id: 7, archived: true } } };
  const all = { ...expect, 6: { worktree_id: 7, archived: true } };
  assert.equal(moveRefused(withArchived, [4], all), false);
  assert.equal(
    moveRefused(withArchived, [4], all, (id) => id === 6),
    true,
    "an archived, empty Chat that started a turn",
  );
  assert.equal(moveRefused(state, [4, 5], expect, undefined, [5]), false, "a Chat still empty is archived in place");
  const used = { ...state, sessions: { ...state.sessions, 5: { ...state.sessions[5], summary: { count: 2 } } } };
  assert.equal(moveRefused(used, [4, 5], expect, undefined, [5]), true, "a Chat that got messages since the check");
});

test("the move reads whether a Chat is running at the moment it applies, not when the Worktree was checked", async () => {
  const busy = [];
  const { calls, run } = harness({ busy });
  await run();
  const check = calls.moves[0].change.busy;
  assert.equal(check(4), false);
  busy.push(RUN_CHAT);
  assert.equal(check(4), true);
});

test("an archived Chat with no messages moves to the Project folder too, so removing the Worktree doesn't delete it", async () => {
  const state = project();
  state.sessions[6] = { id: 6, worktree_id: 7, archived: true };
  const { calls, run } = harness({ state });
  assert.deepEqual(await run(), { removed: true });
  assert.deepEqual(calls.moves[0].ids, [4, 6]);
  assert.deepEqual(calls.moves[0].change.archive, [5]);
});

test("a failed removal moves back only the Chats still where the move put them", () => {
  const previous = { worktree_id: 7, archived: false, written: 1 };
  assert.equal(restorable({ worktree_id: 1, archived: true }, previous), true);
  assert.equal(restorable({ worktree_id: 1, archived: false }, previous), false, "reopened in the Project folder");
  assert.equal(restorable({ worktree_id: 3, archived: true }, previous), false, "moved somewhere else");
  assert.equal(restorable(undefined, previous), false);
});

test("a Chat that starts a turn while the Worktree is checked is never released, so its turn keeps running", async () => {
  const busy = [];
  const { calls, run } = harness({ busy, onStatus: () => busy.push(RUN_CHAT) });
  assert.deepEqual(await run(), { removed: false, reason: "a Chat there changed while it was checked" });
  assert.deepEqual(calls.closed, []);
  assert.deepEqual(calls.moves, []);
});

test("sends to the Worktree's Chats wait from the first release until it is removed, and are let go before the Chats retire", async () => {
  const { calls, run } = harness();
  assert.deepEqual(await run(), { removed: true });
  assert.deepEqual(calls.held, [[RUN_CHAT, `${PROJECT}#5`]]);
  assert.equal(calls.released[0], 0, "released before any Chat is retired");
});

test("a send that arrives while a Chat is released waits and keeps the Worktree, so no turn is stopped", async () => {
  const busy = [];
  const { calls, run } = harness({ busy, onClose: (chatKey) => busy.push(chatKey) });
  assert.deepEqual(await run(), { removed: false, reason: "a Chat there is running" });
  assert.deepEqual(calls.moves, []);
  assert.deepEqual(calls.removed, []);
  assert.ok(calls.released.length > 0, "the hold is let go so the send goes on");
});
