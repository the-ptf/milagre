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

test("Grok's profile links only the user's sign-in and holds the hook that sends calls to Milagre", (t) => {
  const { prepareGrokProfile } = require("./grok-profile.cjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-grok-profile-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const user = path.join(root, "user-grok");
  const profile = path.join(root, "accounts", "grok");
  prepareGrokProfile(profile, { env: { GROK_HOME: user }, execPath: "/opt/node" });
  assert.equal(fs.readlinkSync(path.join(profile, "auth.json")), path.join(user, "auth.json"));
  assert.equal(fs.existsSync(path.join(profile, "config.toml")), false, "the user's config.toml is never copied");
  const { hooks } = JSON.parse(fs.readFileSync(path.join(profile, "hooks", "milagre.json"), "utf8"));
  const [handler] = hooks.PreToolUse[0].hooks;
  assert.equal(hooks.PreToolUse[0].matcher, undefined, "the hook sees every tool");
  assert.equal(handler.command, `"/opt/node" "${path.join(profile, "hooks", "milagre-gate.cjs")}"`);
  assert.deepEqual(handler.env, { ELECTRON_RUN_AS_NODE: "1" });
  // A sign-in that moved (another GROK_HOME) is linked again.
  prepareGrokProfile(profile, { env: { GROK_HOME: path.join(root, "elsewhere") }, execPath: "/opt/node" });
  assert.equal(fs.readlinkSync(path.join(profile, "auth.json")), path.join(root, "elsewhere", "auth.json"));
});

test("the hook asks for every call except reads, and asks when it can't read the call", (t) => {
  const { spawnSync } = require("node:child_process");
  const { prepareGrokProfile } = require("./grok-profile.cjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-grok-gate-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const profile = prepareGrokProfile(path.join(root, "grok"), { env: { GROK_HOME: root } });
  const decide = (input) =>
    JSON.parse(spawnSync(process.execPath, [path.join(profile, "hooks", "milagre-gate.cjs")], { input, encoding: "utf8" }).stdout).decision;
  for (const tool of ["read_file", "list_dir", "grep", "glob"]) assert.equal(decide(JSON.stringify({ toolName: tool })), "allow", tool);
  for (const tool of ["run_terminal_command", "write", "search_replace", "web_fetch", "spawn_subagent", "mcp__milagre__tasks_set"])
    assert.equal(decide(JSON.stringify({ toolName: tool })), "ask", tool);
  assert.equal(decide("not json"), "ask");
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

test("a Grok MCP call shows as its tool and runs a read-only milagre tool without a card; any other tool reaches the card, or is refused on /btw", () => {
  const tools = [
    { name: "chat_list", readOnly: true },
    { name: "chat_start", readOnly: false },
  ];
  const options = [
    { optionId: "allow-once", kind: "allow_once" },
    { optionId: "reject-once", kind: "reject_once" },
  ];
  const useTool = (name) => ({
    toolCall: {
      toolCallId: `call-${name}`,
      title: `${name} \u2014 hook 'global/milagre:pre_tool_use[0].hooks[0]' asks: Milagre decides this call.`,
      kind: "other",
      rawInput: { variant: "UseTool", tool_name: name, tool_input: {} },
      _meta: { "x.ai/tool": { name: "use_tool", kind: "use_tool", read_only: false } },
    },
    options,
  });
  const make = (extra = {}) => {
    const events = [];
    const replies = new Map();
    const session = new AcpSession({
      cwd: os.tmpdir(),
      command: "/bin/grok",
      clientVersion: "test",
      config: grokAcp,
      emit: (event) => events.push(event),
      linked: { tools, url: async () => null, toolsAvailable: () => {} },
      ...extra,
    });
    session.rpc = { respond: (id, result) => replies.set(id, result.outcome.optionId ?? result.outcome.outcome) };
    session.turnActive = true;
    session.permissions.setMode("ask");
    return { session, events, replies };
  };
  const ask = make();
  ask.session.mapUpdate({ sessionUpdate: "tool_call", ...useTool("milagre__chat_list").toolCall });
  assert.equal(ask.events.find((event) => event.type === "step-started").step.title, "Used `chat_list`", "the step names the milagre tool");
  ask.session.askPermission(1, useTool("milagre__chat_list"));
  ask.session.askPermission(2, useTool("chat_list"));
  assert.equal(ask.replies.get(1), "allow-once", "a read-only milagre tool runs");
  assert.equal(ask.replies.get(2), "allow-once", "Grok may drop the server name");
  ask.session.askPermission(3, useTool("milagre__chat_start"));
  assert.equal(ask.replies.has(3), false, "a milagre tool that changes something waits for the user");
  const card = ask.events.find((event) => event.type === "permission-request");
  assert.equal(card.tool, "chat_start");
  assert.doesNotMatch(card.title, /hook/, "the hook's note stays off the card");
  const btw = make({ analysisOnly: true, sideChat: true });
  btw.session.askPermission(4, useTool("milagre__chat_list"));
  btw.session.askPermission(5, useTool("milagre__chat_start"));
  assert.equal(btw.replies.get(4), "allow-once");
  assert.equal(btw.replies.get(5), "reject-once");
});
