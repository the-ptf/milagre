const test = require("node:test");
const assert = require("node:assert/strict");
const { createSubchatDone } = require("./subchat-done.cjs");

function fixture() {
  const state = { sessions: { 4: { id: 4, parent: 2 } } };
  const writes = [];
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const subchatDone = createSubchatDone({
    heldState: () => state,
    chats: { runs: {}, startingTurns: new Set() },
    routines: () => ({ list: () => ({ routines: [] }) }),
    patchChat: async (_projectPath, sessionId, patch) => {
      writes.push(patch);
      if (patch.done) await held;
      state.sessions[sessionId] = { ...state.sessions[sessionId], done_at: patch.done ? 1 : undefined };
    },
  });
  return { state, writes, release, subchatDone };
}

test("a Delegation that starts while a Done write is pending reopens the Subchat after that write", async () => {
  const f = fixture();
  const finished = f.subchatDone.finished("/app#4");
  await new Promise((resolve) => setImmediate(resolve));
  const reached = f.subchatDone.reached("/app#4");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.state.sessions[4].done_at, undefined, "the Done write hasn't landed yet");
  f.release();
  await Promise.all([finished, reached]);
  assert.deepEqual(f.writes, [{ done: true }, { done: false }]);
  assert.equal(f.state.sessions[4].done_at, undefined, "the Chat the new Delegation runs in isn't left Done");
});

test("a Subchat that isn't Done has nothing to reopen", async () => {
  const f = fixture();
  await f.subchatDone.reached("/app#4");
  assert.deepEqual(f.writes, []);
});
