const test = require("node:test");
const assert = require("node:assert/strict");
const { createBtw } = require("./btw.cjs");
const { waitUntil } = require("./agents/test-helpers.cjs");

function fixture(t, overrides = {}) {
  const sessions = [];
  const events = [];
  const btw = createBtw({
    now: () => 42,
    contextFor: async () => ({ provider: "claude", model: "model", transcript: "Saved context" }),
    launch: async (options) => {
      const session = {
        options,
        turns: [],
        closed: false,
        interrupted: false,
        async startTurn(turn) {
          this.turns.push(turn);
        },
        async interrupt() {
          this.interrupted = true;
          options.emit({ type: "text-delta", text: "Late output" });
        },
        async close() {
          this.closed = true;
        },
      };
      sessions.push(session);
      return session;
    },
    emit: (channel, payload) => events.push({ channel, payload }),
    ...overrides,
  });
  t.after(() => btw.close());
  return { btw, sessions, events };
}
const request = { chatId: "/project#1", prompt: "What is this?" };

test("replacement and Stop reject late output and stop only the side session", async (t) => {
  const { btw, sessions } = fixture(t);
  const first = await btw.ask(request);
  await waitUntil(() => sessions[0]?.turns.length);
  await btw.ask({ ...request, prompt: "Another question" });
  await waitUntil(() => sessions[1]?.turns.length);
  assert.equal(sessions[0].closed, true);
  sessions[0].options.emit({ type: "text-delta", text: "Old answer" });
  assert.notEqual(btw.read(request.chatId).requestId, first.requestId);
  assert.equal(btw.read(request.chatId).text, "");
  await btw.stop(request.chatId, null);
  sessions[1].options.emit({ type: "turn-completed" });
  assert.equal(btw.read(request.chatId).status, "cancelled");
  assert.equal(btw.read(request.chatId).text, "");
  assert.equal(sessions[1].closed, true);
});

test("completion closes its process, retains a readable answer, and a later ask takes fresh context and its own tools", async (t) => {
  let context = "First context";
  const f = fixture(t, { contextFor: async () => ({ provider: "kiro", model: "m", transcript: context }) });
  await f.btw.ask(request);
  await waitUntil(() => f.sessions[0]?.turns.length);
  assert.match(f.sessions[0].turns[0].prompt, /First context/);
  f.sessions[0].options.emit({ type: "text-delta", text: "Answer" });
  f.sessions[0].options.emit({ type: "turn-completed" });
  await waitUntil(() => f.sessions[0].closed);
  assert.equal(f.btw.read(request.chatId).text, "Answer");
  context = "New context";
  const tool = { name: "orchestrator_propose_idea", readOnly: true };
  await f.btw.ask(request, { tools: [tool] });
  await waitUntil(() => f.sessions[1]?.turns.length);
  assert.match(f.sessions[1].turns[0].prompt, /New context/);
  assert.doesNotMatch(f.sessions[1].turns[0].prompt, /First context/);
  assert.deepEqual([f.sessions[0].options.tools, f.sessions[1].options.tools], [[], [tool]]);
});

test("Stop during launch closes the new process before sending a prompt", async (t) => {
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let closed = false;
  const f = fixture(t, {
    launch: async () => {
      await gate;
      return {
        startTurn() {
          assert.fail("Stopped launch sent a prompt");
        },
        async interrupt() {},
        async close() {
          closed = true;
        },
      };
    },
  });
  await f.btw.ask(request);
  await f.btw.stop(request.chatId);
  release();
  await f.btw.closeChat(request.chatId);
  assert.equal(closed, true);
  assert.equal(f.btw.read(request.chatId), null);
});

for (const provider of ["claude", "codex"]) {
  test(`${provider} forks the parent session rather than resuming it in place`, async (t) => {
    const f = fixture(t, { contextFor: async () => ({ provider, model: "m", parentNativeId: "parent" }) });
    await f.btw.ask(request);
    await waitUntil(() => f.sessions[0]?.turns.length);
    assert.equal(f.sessions[0].options.forkSession, true);
    assert.equal(f.sessions[0].options.resumeId, "parent");
    assert.equal(f.sessions[0].turns[0].prompt, request.prompt);
  });
}

test("a dismissal clears only the answer it was shown, never a newer one from another device", async (t) => {
  const { btw, sessions } = fixture(t);
  const shown = await btw.ask(request);
  await waitUntil(() => sessions[0]?.turns.length);
  sessions[0].options.emit({ type: "text-delta", text: "First answer" });
  sessions[0].options.emit({ type: "turn-completed" });
  const newer = await btw.ask({ ...request, prompt: "Asked on the phone" });
  await waitUntil(() => sessions[1]?.turns.length);
  sessions[1].options.emit({ type: "text-delta", text: "Newer answer" });
  sessions[1].options.emit({ type: "turn-completed" });
  const stale = await btw.stop(request.chatId, { clear: true, requestId: shown.requestId });
  assert.equal(stale.requestId, newer.requestId);
  assert.equal(btw.read(request.chatId).text, "Newer answer");
  assert.equal(btw.read(request.chatId).status, "completed");
  assert.equal(await btw.stop(request.chatId, { clear: true, requestId: newer.requestId }), null);
  assert.equal(btw.read(request.chatId), null);
});

test("an idle ask leaves the owner's side question running, even one still loading its context", async (t) => {
  let release;
  const loading = new Promise((resolve) => (release = resolve));
  let calls = 0;
  const f = fixture(t, {
    contextFor: async () => {
      calls += 1;
      if (calls === 1) await loading;
      return { provider: "claude", model: "model", transcript: "Saved context" };
    },
  });
  const owner = f.btw.ask(request);
  const automatic = f.btw.ask({ ...request, prompt: "Look for follow-ups" }, { idle: true });
  release();
  assert.equal((await owner).question, "What is this?");
  assert.equal(await automatic, null);
  await waitUntil(() => f.sessions[0]?.turns.length);
  assert.equal(f.btw.read(request.chatId).status, "running");
  assert.equal(f.sessions.length, 1);
  assert.equal(f.sessions[0].closed, false);
});

test("an idle ask leaves an answer the owner hasn't dismissed, and runs once it's gone", async (t) => {
  const f = fixture(t);
  const automatic = () => f.btw.ask({ ...request, prompt: "Look for follow-ups" }, { idle: true });
  const { requestId } = await f.btw.ask(request);
  await waitUntil(() => f.sessions[0]?.turns.length);
  f.sessions[0].options.emit({ type: "text-delta", text: "The answer" });
  f.sessions[0].options.emit({ type: "turn-completed" });
  assert.equal(await automatic(), null);
  assert.deepEqual([f.btw.read(request.chatId).requestId, f.btw.read(request.chatId).text], [requestId, "The answer"]);
  await f.btw.stop(request.chatId, { clear: true });
  assert.equal((await automatic()).question, "Look for follow-ups");
});
