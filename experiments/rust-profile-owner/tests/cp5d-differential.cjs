// The Node side of the CP5d agent tool differential (tests/cp5d_differential.rs drives it): the approval cards a
// Chat's agent raises in its caller's Chat, chat_set_mode, chat_respond and chat_start, on the CP5c fixture.
// Same commands as cp5b-differential.cjs.
const path = require("node:path");
const base = require("./cp5b-differential.cjs");
const cp5c = require("./cp5c-differential.cjs");

const repo = path.resolve(__dirname, "../../..");
const [command, first, second] = process.argv.slice(2);
const SERVED = require("../src/agent_tools.json").tools.map((tool) => tool.name);

// The agent session Node's providers hold: approval cards wait in `permissions` (PendingPermissions), close at the
// turn's end, an interrupt or close, and follow the session's permission mode.
function decorate(session, options) {
  const { PendingPermissions } = require(path.join(repo, "packages/core/src/agents/permissions.cjs"));
  const emit = options.emit;
  const permissions = new PendingPermissions(emit);
  session.permissions = permissions;
  session.options = {
    ...options,
    emit: (event) => {
      if (/^turn-(completed|failed|cancelled)$/.test(event.type)) permissions.cancelAll();
      emit(event);
    },
  };
  const start = session.startTurn;
  session.startTurn = async (request) => {
    permissions.setMode(request.permissionMode);
    return start(request);
  };
  const interrupt = session.interrupt;
  session.interrupt = async () => {
    permissions.cancelAll();
    return interrupt();
  };
  const close = session.close;
  session.close = async () => {
    permissions.cancelAll();
    return close();
  };
  session.setPermissionMode = async (mode) => permissions.setMode(mode);
  session.respondToPermission = (requestId, decision) => permissions.resolve(requestId, decision);
  session.answerQuestion = () => false;
}

function scenario(layout) {
  const { alpha, beta, gamma } = layout;
  const chat = (id, project = alpha) => `${project}#${id}`;
  const run = (caller, name, input) => ({ call: ["command:run", [{ chatId: chat(caller), name, input }]] });
  const start = (as, caller, name, input) => ({ start: ["command:run", [{ chatId: chat(caller), name, input }]], as });
  const send = (session, body, id) => ({
    call: [
      "chat:send",
      [{ projectPath: alpha, sessionId: session, provider: "claude", model: "m", body, prompt: body, images: [], files: [], clientMessageId: id }],
    ],
    quiet: true,
  });
  const card = (id, decision, extra = {}) => ({ card: { chatId: chat(id), decision, ...extra } });
  const respond = (id, requestId, decision) => ({ call: ["agent:respond-permission", [{ chatId: chat(id), requestId, decision }]] });
  return [
    { call: ["project:read", [alpha, { state: true }]], quiet: true },
    { call: ["project:read", [beta, { state: true }]], quiet: true },
    { call: ["command:list", [{ chatId: chat(1) }]], list: true },
    run(9, "worktree_list", { projectPath: gamma }),
    respond(1, "nope", "allow"),
    respond(1, "nope", "maybe"),
    send(1, "Work for a while", "cm-1"),
    { emit: [1, { type: "session-started", nativeId: "native-1" }] },
    start("allow", 1, "worktree_list", { projectPath: gamma }),
    card(1, "allow"),
    { finish: "allow" },
    { disk: true },
    start("deny", 1, "chat_list", { projectPath: gamma }),
    card(1, "deny"),
    { finish: "deny" },
    respond(1, "nope", "allow"),
    start("grant", 1, "chat_read", { projectPath: gamma, chatId: chat(1, gamma) }),
    card(1, "maybe", { keep: true }),
    card(1, "allow-for-chat"),
    { finish: "grant" },
    { disk: true },
    run(1, "worktree_list", { projectPath: gamma }),
    run(1, "project_list", {}),
    start("stopped", 1, "worktree_list", { projectPath: beta }),
    card(1, undefined),
    { call: ["agent:interrupt", [chat(1)]], quiet: true },
    { emit: [1, { type: "turn-cancelled" }] },
    // Node saves the interrupted turn once more at a time of its own, after or before its turn-cancelled.
    { finish: "stopped", saves: true },
    { idle: true },
    send(1, "Again", "cm-2"),
    { emit: [1, { type: "session-started", nativeId: "native-1" }] },
    start("ended", 1, "chat_search", { projectPath: beta, query: "answer" }),
    card(1, undefined),
    { emit: [1, { type: "turn-completed" }] },
    { finish: "ended" },
    { idle: true },
    { state: true },
    ...steering(layout),
  ];
}

function steering({ alpha }) {
  const chat = (id) => `${alpha}#${id}`;
  const tool = (caller, name, input) => ({ call: ["command:run", [{ chatId: chat(caller), name, input: { projectPath: alpha, ...input } }]] });
  const start = (as, caller, name, input) => ({ start: ["command:run", [{ chatId: chat(caller), name, input: { projectPath: alpha, ...input } }]], as });
  const send = (session, body, id, permissionMode) => ({
    call: [
      "chat:send",
      [{ projectPath: alpha, sessionId: session, provider: "claude", model: "m", body, prompt: body, images: [], files: [], clientMessageId: id, permissionMode }],
    ],
    quiet: true,
  });
  const mode = (caller, target, permissionMode) => tool(caller, "chat_set_mode", { chatId: chat(target), permissionMode });
  const respond = (caller, target, input) => tool(caller, "chat_respond", { chatId: chat(target), ...input });
  const card = (decision) => ({ card: { chatId: chat(1), decision } });
  const question = (requestId) => ({
    type: "question-request",
    requestId,
    questions: [{ id: "a", header: "Pick", question: "Which?", options: [{ label: "x" }, { label: "y" }] }],
  });
  return [
    mode(1, 9, "auto"),
    mode(1, 99, "auto"),
    send(9, "Busy", "cm-9"),
    { emit: [9, { type: "session-started", nativeId: "native-9" }] },
    send(1, "Steer", "cm-3", "ask"),
    { emit: [1, { type: "session-started", nativeId: "native-1" }] },
    mode(1, 9, "ask"),
    start("deny", 1, "chat_set_mode", { chatId: chat(9), permissionMode: "full" }),
    card("deny"),
    { finish: "deny" },
    start("raise", 1, "chat_set_mode", { chatId: chat(9), permissionMode: "auto" }),
    card("allow"),
    { finish: "raise" },
    mode(7, 9, "full"),
    { emit: [9, { type: "permission-request", requestId: "perm-1", kind: "command", tool: "Bash", title: "Run this command?", command: "ls" }] },
    { emit: [9, question("q-1")] },
    respond(9, 9, { requestId: "perm-1", decision: "allow" }),
    respond(1, 9, { requestId: "nope", decision: "allow" }),
    respond(1, 9, { requestId: "perm-1" }),
    respond(1, 9, { requestId: "perm-1", decision: "allow", suggest: true }),
    tool(1, "chat_read", { chatId: chat(9) }),
    start("allow", 1, "chat_respond", { chatId: chat(9), requestId: "perm-1", decision: "allow" }),
    card("allow"),
    { finish: "allow" },
    respond(1, 9, { requestId: "perm-1", decision: "deny" }),
    start("answers", 1, "chat_respond", { chatId: chat(9), requestId: "q-1", answers: { a: ["x", "y"] } }),
    card("allow"),
    { finish: "answers" },
    respond(1, 9, { requestId: "q-1" }),
    respond(1, 9, { requestId: "q-1", answers: null }),
    respond(2, 9, { requestId: "perm-1", decision: "allow-for-chat" }),
    respond(2, 9, { requestId: "q-1", answers: { a: ["y"], b: ["z"] } }),
    start("auto", 1, "chat_list", { projectPath: alpha.replace(/alpha$/, "beta") }),
    card(undefined),
    mode(2, 1, "full"),
    { finish: "auto" },
    mode(2, 9, "full"),
    { emit: [1, { type: "permission-request", requestId: "perm-2", kind: "command", tool: "Bash", title: "Run this command?", command: "pwd" }] },
    { emit: [1, question("q-2")] },
    respond(4, 1, { requestId: "perm-2", decision: "allow" }),
    respond(4, 1, { requestId: "q-2", answers: null }),
    respond(4, 1, { requestId: "q-2", answers: { a: ["  "] } }),
    respond(4, 1, { requestId: "q-2", answers: { a: ["x"] } }),
    respond(2, 1, { requestId: "q-2", answers: { a: ["x"] } }),
    { emit: [9, { type: "turn-completed" }] },
    { emit: [1, { type: "turn-completed" }] },
    { idle: true },
    { state: true },
    ...starting({ alpha }),
  ];
}

function starting({ alpha }) {
  const chat = (id) => `${alpha}#${id}`;
  const command = (caller, input) => ["command:run", [{ chatId: chat(caller), name: "chat_start", input: { projectPath: alpha, ...input } }]];
  const begin = (caller, requestId, input) => ({ call: command(caller, { requestId, ...input }) });
  const start = (as, caller, requestId, input) => ({ start: command(caller, { requestId, ...input }), as });
  const card = (decision) => ({ card: { chatId: chat(1), decision } });
  const file = `${alpha}/a.txt`;
  const turn = (id, provider) => [
    { emit: [id, { type: "session-started", nativeId: `native-${id}` }], provider },
    { emit: [id, { type: "turn-completed" }], provider },
    { idle: true },
  ];
  return [
    begin(1, "s-1", { chatId: chat(99), prompt: "Hi" }),
    begin(1, "s-1", { chatId: chat(99), prompt: "Hi" }),
    begin(1, "s-1", { chatId: chat(98), prompt: "Hi" }),
    begin(1, "s-2", { chatId: chat(3), prompt: "Hi" }),
    begin(1, "s-3", { chatId: chat(5), prompt: "Hi" }),
    begin(1, "s-4", { chatId: chat(5), prompt: "Hi", model: "m", files: [file] }),
    begin(1, "s-5", { chatId: chat(9), prompt: "Hi", files: ["a.txt"] }),
    begin(1, "s-6", { chatId: chat(9), prompt: "Hi", files: [`${alpha}/missing.txt`] }),
    begin(1, "s-7", { chatId: chat(9), prompt: "Hi", files: ["/etc/hosts"] }),
    begin(1, "s-8", { chatId: chat(9), prompt: "Hi", images: [file] }),
    begin(1, "s-9", { chatId: chat(9), prompt: "   " }),
    begin(7, "s-10", { chatId: chat(9), prompt: "Hi" }),
    {
      call: ["chat:send", [{ projectPath: alpha, sessionId: 1, provider: "claude", model: "m", body: "Hand off", prompt: "Hand off", images: [], files: [], clientMessageId: "cm-4", permissionMode: "ask" }]],
      quiet: true,
    },
    { emit: [1, { type: "session-started", nativeId: "native-1" }] },
    start("deny", 1, "s-11", { chatId: chat(9), prompt: "  Ship it  " }),
    card("deny"),
    { finish: "deny" },
    begin(1, "s-11", { chatId: chat(9), prompt: "  Ship it  " }),
    start("allow", 1, "s-12", { chatId: chat(9), prompt: "Ship it", files: [file] }),
    card("allow-for-chat"),
    { finish: "allow" },
    { emit: [9, { type: "session-started", nativeId: "native-9" }] },
    { emit: [9, { type: "turn-completed" }] },
    { emit: [1, { type: "turn-completed" }] },
    { idle: true },
    begin(1, "s-12", { chatId: chat(9), prompt: "Ship it", files: [file] }),
    begin(1, "s-13", { chatId: chat(2), prompt: "Take it slow", permissionMode: "ask", effort: "low" }),
    begin(1, "s-15", { chatId: chat(2), prompt: "Take it slow", permissionMode: "ask", effort: "low", model: "x" }),
    ...turn(2, "codex"),
    begin(1, "s-14", { chatId: chat(12), prompt: "Feature?", model: "m2" }),
    ...turn(12),
    { state: true },
  ];
}

const plan = (layout) => ({ steps: scenario(layout), served: SERVED, decorate, runtimeOptions: { agentModels: async () => ({}) } });

module.exports = { decorate, scenario };

if (require.main === module)
  (async () => {
    if (command === "setup") return cp5c.setup(first);
    if (command === "node") return base.nodeRun(cp5c.layoutOf(first), second, plan(cp5c.layoutOf(first)));
    if (command === "client") return base.clientRun(cp5c.layoutOf(first), second, plan(cp5c.layoutOf(first)));
    if (command === "compare") return base.compare(first, second);
    throw new Error(`Unknown command ${command}`);
  })().then(
    () => {
      if (command === "node" || command === "client") process.exit(process.exitCode ?? 0);
    },
    (error) => {
      console.error(error);
      process.exit(1);
    },
  );
