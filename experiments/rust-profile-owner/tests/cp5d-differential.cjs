// The Node side of the CP5d agent tool differential (tests/cp5d_differential.rs drives it): the approval cards a
// Chat's agent raises in its caller's Chat, and the steering and Worktree tools behind them, on the CP5c fixture.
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
