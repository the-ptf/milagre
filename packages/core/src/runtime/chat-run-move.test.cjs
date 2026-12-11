const assert = require("node:assert/strict");
const test = require("node:test");
const { registerChatRetire } = require("./chat-lifecycle.cjs");

function setup({ failSaves = 0 } = {}) {
  let state = { sessions: { 4: { id: 4, worktree_id: 7, summary: { count: 2 } }, 5: { id: 5, worktree_id: 7 } } };
  let failures = failSaves;
  const editProject = async (_projectPath, change) => {
    state = change(state);
    if (failures-- > 0) throw new Error("couldn't save");
  };
  const { moveRunChats } = registerChatRetire({
    commands: { handle: () => {} },
    chats: {},
    editProject,
    heldState: () => state,
    needsUserAt: new Map(),
    scopeStates: { has: () => true, get: async () => state },
    states: {},
    retirement: { retireChat: async () => ({}) },
  });
  return { moveRunChats, state: () => state, set: (next) => (state = next) };
}

const move = (moveRunChats) =>
  moveRunChats("/code/app", [4], {
    worktreeId: 1,
    formerWorktree: { path: "/worktrees/a", name: "a" },
    archive: [5],
    expect: { 4: { worktree_id: 7, archived: false }, 5: { worktree_id: 7, archived: false } },
  });

test("a moved Chat goes to the Project folder, archived, naming where it ran", async () => {
  const { moveRunChats, state } = setup();
  assert.deepEqual(await move(moveRunChats), {
    4: { worktree_id: 7, archived: undefined, written: 1 },
    5: { worktree_id: 7, archived: undefined, written: 7 },
  });
  assert.deepEqual(state().sessions[4], { id: 4, worktree_id: 1, summary: { count: 2 }, archived: true, formerWorktree: { path: "/worktrees/a", name: "a" } });
});

test("a move whose save fails moves the Chat back before the failure reaches the caller", async () => {
  const { moveRunChats, state } = setup({ failSaves: 1 });
  await assert.rejects(move(moveRunChats), /couldn't save/);
  assert.deepEqual(state().sessions[4], { id: 4, worktree_id: 7, summary: { count: 2 }, archived: undefined });
});

test("a Chat to archive in place that got messages since the check refuses the move, so the Worktree and its transcript stay", async () => {
  const { moveRunChats, state, set } = setup();
  set({ ...state(), sessions: { ...state().sessions, 5: { id: 5, worktree_id: 7, summary: { count: 1 } } } });
  assert.equal(await move(moveRunChats), null);
  assert.deepEqual(state().sessions[5], { id: 5, worktree_id: 7, summary: { count: 1 } });
  assert.equal(state().sessions[4].worktree_id, 7);
});
