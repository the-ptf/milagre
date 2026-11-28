const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { AcpRpc } = require("./acp-rpc.cjs");
const { AcpSession } = require("./acp-session.cjs");
const { GROK_ACP_ARGS, grokAcp } = require("./grok-acp.cjs");
const { isTerminal } = require("./events.cjs");
const { waitUntil } = require("./test-helpers.cjs");

const FAKE = path.join(__dirname, "fixtures", "fake-acp-agent.cjs");

function grok(t, options = {}) {
  const events = [];
  const spawned = [];
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-grok-cwd-"));
  const session = new AcpSession({
    cwd,
    command: "/Users/me/.grok/bin/grok",
    args: GROK_ACP_ARGS,
    clientVersion: "test",
    config: grokAcp,
    emit: (event) => events.push(event),
    createRpc: (rpc) => {
      spawned.push(rpc);
      return new AcpRpc({ ...rpc, command: process.execPath, args: [FAKE], env: { ...rpc.env, FAKE_SCENARIO: "reply" } });
    },
    ...options,
  });
  t.after(async () => {
    await session.close();
    fs.rmSync(cwd, { recursive: true, force: true });
  });
  return { session, events, spawned };
}
const ended = (events) => waitUntil(() => events.some(isTerminal));

test("every Grok process starts in Grok's ask mode, whatever its config.toml sets", async (t) => {
  const { session, events, spawned } = grok(t);
  await session.startTurn({ prompt: "Hi", images: [], model: "grok:grok-4.6", permissionMode: "full" });
  await ended(events);
  assert.deepEqual(spawned[0].args, ["--permission-mode", "default", "agent", "stdio"]);
});

test("a prompt that turns Grok's approvals off or adds a hook is refused before Grok starts", async (t) => {
  for (const prompt of ["/always-approve on", "  /hooks-add pre_tool_use x", "/hooks-trust"]) {
    const { session, events, spawned } = grok(t);
    await session.startTurn({ prompt, images: [], model: "grok:grok-4.6", permissionMode: "ask" });
    const end = events.find(isTerminal);
    assert.equal(end.type, "turn-failed", prompt);
    assert.match(end.message, /keeps Grok's approvals/);
    assert.equal(spawned.length, 0, prompt);
  }
  const { session, events } = grok(t);
  await session.startTurn({ prompt: "Explain /always-approve to me", images: [], model: "grok:grok-4.6", permissionMode: "ask" });
  await ended(events);
  assert.equal(events.find(isTerminal).type, "turn-completed");
});

test("a read-only turn doesn't run on Grok: it fails with a reason instead of starting the agent", async (t) => {
  const { session, events, spawned } = grok(t, { analysisOnly: true, sideChat: true });
  await session.startTurn({ prompt: "What does this do?", images: [], model: "grok:grok-4.6", permissionMode: "ask" });
  const end = events.find(isTerminal);
  assert.equal(end.type, "turn-failed");
  assert.match(end.message, /read-only/);
  assert.equal(spawned.length, 0);
});

test("a Grok command shows as the command it runs, from the kind Grok names only in its _meta", () => {
  const { mapAcpUpdate } = require("./acp-events.cjs");
  const state = { turnId: "t" };
  const call = {
    sessionUpdate: "tool_call",
    toolCallId: "call-1",
    title: "run_terminal_command",
    rawInput: { command: "echo yes > approved.txt" },
    _meta: { "x.ai/tool": { name: "run_terminal_command", kind: "execute", read_only: false } },
  };
  const [started] = mapAcpUpdate(call, state);
  assert.equal(started.type, "step-started");
  assert.equal(started.step.kind, "shell");
  assert.equal(started.step.title, "Ran `echo yes > approved.txt`");
});
