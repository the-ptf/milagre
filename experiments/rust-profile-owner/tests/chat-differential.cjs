// The Node side of the CP4b Chat lifecycle differential (tests/chat_differential.rs drives it).
//
//   node chat-differential.cjs setup <isolation>          seed a throwaway profile, Project, accounts and Delegations
//   node chat-differential.cjs node <isolation> <out>     run the scenario on this repo's Node daemon with fake agents
//   node chat-differential.cjs client <isolation> <out>   run it against the owner serving now (the Rust one); agent
//                                                        events go out as `EMIT <json>` lines, each answered `OK`
//   node chat-differential.cjs compare <a> <b>            both recordings answer, change and announce the same
//   node chat-differential.cjs rollback <isolation> <out> Node reopens the profile and reads the Project back
//
// No provider, account or network is used: agents are in-process fakes, and the only "CLI" is a script that answers
// `auth status` from the account directory's name.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const { spawn } = require("node:child_process");
const { once } = require("node:events");

const repo = path.resolve(__dirname, "../../..");
const [command, first, second] = process.argv.slice(2);
const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DATE = Date.parse("2026-11-01T10:00:00.000Z");

function layoutOf(rootArg) {
  const root = fs.realpathSync(rootArg);
  assert(fs.existsSync(path.join(root, "MILAGRE-ISOLATED-COPY")), "not an isolated copy");
  return {
    root,
    dataDir: path.join(root, "profile"),
    home: path.join(root, "home"),
    chatsHome: path.join(root, "chats"),
    worktreeRoot: path.join(root, "worktrees"),
    alpha: path.join(root, "alpha"),
    claude: path.join(root, "bin", "claude"),
  };
}

function seed(project) {
  const message = (id, session, role, body) => ({ id, session_id: session, role, body, createdAt: DATE + id * 1000 });
  return {
    next_id: 50,
    worktrees: { 1: { id: 1, path: project, name: "alpha" } },
    sessions: {
      1: {
        id: 1,
        worktree_id: 1,
        title: "Main",
        provider: "claude",
        model: "m",
        suggestion: "Try the tests",
        suggestionTurnId: "t-1",
        plan: { steps: ["one"] },
      },
      2: { id: 2, worktree_id: 1, title: "Subchat", provider: "claude", parent: 1 },
      3: {
        id: 3,
        worktree_id: 1,
        title: "Limited",
        provider: "claude",
        limitTurn: { provider: "claude", accountId: "default", at: "2099-01-01T00:00:00.000Z", stoppedAt: DATE, automatic: true, sourceMessageId: 8 },
        limitResume: { provider: "claude", accountId: "default", sendId: "send-1", mode: "manual", at: "2099-01-01T00:00:00.000Z" },
      },
      4: {
        id: 4,
        worktree_id: 1,
        title: "Subagents",
        provider: "codex",
        subagents: [
          { id: "sa-run", title: "runner", status: "running" },
          { id: "sa-done", title: "done", status: "completed" },
          { id: "sa-adv", title: "advisor", status: "running", source: "milagre-advisor" },
        ],
      },
      5: { id: 5, worktree_id: 1, title: "Read only", readOnlyReason: "This Chat is read-only for the test." },
      6: { id: 6, worktree_id: 1, title: "Empty", provider: "claude" },
      7: { id: 7, worktree_id: 1, title: "Archived", archived: true },
      8: { id: 8, worktree_id: 1, title: "Background", provider: "claude", backgroundTasks: [{ id: "bg-1", startedAt: DATE }] },
      9: { id: 9, worktree_id: 1, title: "To delete", provider: "claude" },
      10: { id: 10, worktree_id: 1, title: "Deleted while running", provider: "claude" },
      11: { id: 11, worktree_id: 1, title: "Limit live", provider: "claude" },
    },
    messages: [
      { ...message(1, 1, "user", "First question"), clientMessageId: "cm-1" },
      message(2, 1, "assistant", "First answer"),
      { ...message(3, 1, "user", "Second question"), clientMessageId: "cm-3", operationId: "op-x" },
      message(4, 1, "assistant", "Second answer"),
      message(5, 2, "user", "Subchat question"),
      message(6, 2, "assistant", "Subchat answer"),
      message(7, 3, "user", "Limited question"),
      message(8, 3, "assistant", "Usage limit reached"),
      message(9, 4, "user", "Run helpers"),
      message(10, 7, "user", "Archived question"),
      message(11, 8, "user", "Background work"),
      message(12, 9, "user", "Delete me"),
      message(13, 9, "assistant", "Deleted answer"),
      message(14, 10, "user", "Running then deleted"),
    ],
  };
}

async function setup(rootArg) {
  const layout = layoutOf(rootArg);
  for (const folder of [layout.dataDir, layout.home, layout.alpha, path.dirname(layout.claude)]) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    layout.claude,
    '#!/bin/sh\nname=$(basename "${CLAUDE_CONFIG_DIR:-default}")\ncase "$name" in bbbb*) in=false;; *) in=true;; esac\nprintf \'{"loggedIn":%s,"email":"%s@example.test"}\\n\' "$in" "$name"\n',
    { mode: 0o755 },
  );
  const { saveProjectState } = require(path.join(repo, "packages/core/src/project-store.cjs"));
  await saveProjectState(layout.alpha, seed(layout.alpha));
  const at = new Date(DATE).toISOString();
  fs.writeFileSync(path.join(layout.dataDir, "recent-projects.json"), JSON.stringify([{ path: layout.alpha, name: "alpha", openedAt: at }]));
  fs.writeFileSync(
    path.join(layout.dataDir, "project-registry.json"),
    JSON.stringify({ scanned: true, projects: [{ id: layout.alpha, path: layout.alpha, name: "alpha", position: null, openedAt: at }], links: [] }, null, 2),
  );
  fs.mkdirSync(path.join(layout.dataDir, "accounts"), { mode: 0o700 });
  fs.writeFileSync(
    path.join(layout.dataDir, "accounts", "accounts.json"),
    JSON.stringify({
      scopes: {},
      accounts: [
        { id: A, provider: "claude", label: "Work" },
        { id: B, provider: "claude", label: "Signed out" },
      ],
      selected: { claude: "default" },
    }),
    { mode: 0o600 },
  );
  fs.writeFileSync(
    path.join(layout.dataDir, "delegations.json"),
    JSON.stringify({ delegations: [{ id: "d-old", status: "completed", from_chat: "x#1", to_chat: "y#1" }], negotiations: [], grants: [], extra: 1 }),
  );
  console.log(JSON.stringify(layout));
}

function cleanEnvironment(layout) {
  for (const name of Object.keys(process.env))
    if (/^(ELECTRON_|MILAGRE_|CLAUDE_|CODEX_|ANTHROPIC_|OPENAI_|GEMINI_|GOOGLE_|GIT_)/.test(name) || /TOKEN|SECRET|API_KEY|PASSWORD/.test(name))
      delete process.env[name];
  process.env.HOME = layout.home;
  process.env.GIT_CONFIG_NOSYSTEM = "1";
}

// The clock both owners read: the scenario moves it forward to let a usage limit reset.
const HOUR = 60 * 60 * 1000;
let shift = 0;
const now = () => Date.now() + shift;

// The scenario: every step is a call, an agent event for a Chat, a wait until no turn runs or until the state
// shows something, or the clock moving forward.
function scenario(alpha) {
  const chat = (id) => `${alpha}#${id}`;
  const send = (session, body, id) => [
    "chat:send",
    [{ projectPath: alpha, sessionId: session, provider: "claude", model: "m", body, prompt: body, images: [], files: [], clientMessageId: id }],
  ];
  const limited = () => ({
    type: "turn-failed",
    message: "Usage limit reached",
    limit: { provider: "claude", accountId: A, resetsAt: new Date(now() + HOUR).toISOString() },
  });
  const pending = (state) => Boolean(state.sessions[11]?.limitResume);
  const lastKind = (state) => state.messages.filter((message) => message.session_id === 11).at(-1)?.context?.kind;
  return [
    { call: ["project:read", [alpha, { state: true }]], quiet: true },
    { call: ["accounts:list", []] },
    { call: ["accounts:list", [true]] },
    { call: ["accounts:scope", [alpha]] },
    { call: ["accounts:scope", [null]] },
    { call: ["accounts:scope", [""]] },
    { call: ["accounts:scope", [path.join(alpha, "nope")]] },
    { call: ["accounts:select", ["claude", B]] },
    { call: ["accounts:select", ["nope", "default"]] },
    { call: ["accounts:select", ["claude", "missing"]] },
    { call: ["chat:limit-resume:cancel", [alpha, 3, ""]] },
    { call: ["chat:limit-resume:cancel", [alpha, 0, "send-1"]] },
    { call: ["chat:limit-resume:cancel", [alpha, 3, "wrong"]] },
    { call: ["chat:limit-resume:cancel", [alpha, 3, "send-1"]] },
    { call: ["chat:limit-resume", [alpha, 3, 0]] },
    { call: ["chat:limit-resume", [alpha, 6, 8]] },
    { call: ["chat:limit-resume", [path.join(alpha, "nope"), 6, 8]] },
    { call: ["accounts:select", ["claude", A]] },
    { call: ["accounts:assign", [alpha, "claude", A]] },
    { call: ["accounts:assign", [alpha, "claude", B]] },
    { call: ["accounts:assign", [alpha, "nope", A]] },
    { call: ["accounts:assign", [path.join(alpha, "nope"), "claude", A]] },
    { call: ["accounts:assign", [alpha, "claude", null]] },
    { call: ["accounts:scope", [alpha]] },
    { call: ["subagent:stop", [chat(99), "x"]] },
    { call: ["subagent:stop", [chat(4), ""]] },
    { call: ["subagent:stop", [chat(4), "sa-run", "yes"]] },
    { call: ["subagent:stop", [chat(4), "sa-done"]] },
    { call: ["subagent:stop", [chat(4), "sa-adv"]] },
    { call: ["subagent:stop", [chat(4), "sa-run"]] },
    { call: ["subagent:stop", [chat(4), "sa-run", true]] },
    { call: ["chat:fork", [alpha, 0]] },
    { call: ["chat:fork", [alpha, 99]] },
    { call: ["chat:fork", [alpha, 1, { messageId: 0 }]] },
    { call: ["chat:fork", [alpha, 1, { messageId: 999 }]] },
    { call: ["chat:fork", [alpha, 7]] },
    { call: ["chat:fork", [alpha, 5]] },
    { call: ["chat:fork", [alpha, 1, { messageId: 3 }]] },
    { call: ["chat:fork", [alpha, 1]] },
    { call: ["chat:fork", [alpha, 6]] },
    { call: ["chat:fork", [alpha, 2, { operationId: "op-fork" }]] },
    { call: ["chat:fork", [alpha, 2, { operationId: "op-fork" }]] },
    { state: true },
    { call: ["chat:detach", ["", "x"]] },
    { call: ["chat:detach", [alpha, 1]] },
    { call: ["chat:detach", [alpha, 2]] },
    { call: ["chat:detach", [alpha, 2]] },
    { call: ["chat:reload", [chat(5)]] },
    { call: ["chat:reload", [chat(8)]] },
    { call: ["chat:reload", [chat(99)]] },
    { call: ["chat:reload", [chat(1)]] },
    { call: ["chat:reload", [chat(6)]] },
    { call: ["chat:delete", [alpha, 0]] },
    { call: ["chat:delete", [alpha, 99]] },
    { call: ["chat:delete", [alpha, 9]] },
    { call: ["chat:delete", [alpha, 9]] },
    { state: true },
    { call: send(2, "Start a subagent", "cm-send-2"), quiet: true },
    { emit: [2, { type: "subagent-update", agent: { id: "sa-live", status: "running", description: "Look around", background: true } }] },
    { emit: [2, { type: "background-tasks", tasks: [{ id: "bg-live", kind: "local_bash", title: "sleep 9" }] }] },
    { call: ["chat:reload", [chat(2)]] },
    { call: ["subagent:stop", [chat(2), "sa-live"]] },
    { call: ["subagent:stop", [chat(2), "sa-live", true]], quiet: true },
    { idle: true },
    { call: ["project:read", [alpha, { state: true }]] },
    { call: ["project:read", [alpha, { state: true }]] },
    { state: true },
    { call: send(6, "Start a turn", "cm-send-6"), quiet: true },
    { emit: [6, { type: "session-started", nativeId: "native-6" }] },
    { call: ["chat:limit-switch", [alpha, 6, "claude", A]] },
    { emit: [6, { type: "turn-completed" }] },
    { idle: true },
    { call: ["chat:limit-switch", [path.join(alpha, "nope"), 6, "claude", A]] },
    { call: ["chat:limit-switch", [alpha, 6, "claude", ""]] },
    { call: ["chat:limit-switch", [alpha, 6, "claude", B]] },
    { call: ["chat:limit-switch", [alpha, 99, "claude", A]] },
    { call: ["chat:limit-switch", [alpha, 6, "claude", A]], quiet: true },
    { emit: [6, { type: "turn-completed" }] },
    { idle: true },
    { state: true },
    { call: send(1, "Run then reload", "cm-send-1"), quiet: true },
    { call: ["chat:reload", [chat(1)]], quiet: true },
    { idle: true },
    { call: send(10, "Run then delete", "cm-send-10"), quiet: true },
    { call: ["chat:delete", [alpha, 10]], quiet: true },
    { idle: true },
    { state: true },
    { call: ["accounts:list", []] },
    { call: send(11, "Write the report", "cm-send-11"), quiet: true },
    { emit: [11, { type: "session-started", nativeId: "native-11" }] },
    { emit: [11, limited] },
    { until: pending },
    { state: true },
    { clock: HOUR + 61_000 },
    { until: (state) => lastKind(state) === "limit-reset" },
    { emit: [11, { type: "turn-completed" }] },
    { idle: true },
    { state: true },
    { call: send(11, "Write it again", "cm-send-11b"), quiet: true },
    { emit: [11, limited] },
    { until: pending },
    { call: ["chat:limit-resume:cancel", [alpha, 11, { $send: 11 }]] },
    { call: ["chat:limit-resume", [alpha, 11, 1]] },
    { call: ["chat:limit-resume", [alpha, 11, { $source: 11 }]] },
    { call: ["chat:limit-resume", [alpha, 11, { $source: 11 }]] },
    { state: true },
    { call: send(11, "Never mind", "cm-send-11c"), quiet: true },
    { emit: [11, { type: "turn-completed" }] },
    { idle: true },
    { call: ["chat:limit-resume", [alpha, 11, { $source: 11 }]] },
    { state: true },
    { call: send(6, "Ask me", "cm-send-6b"), quiet: true },
    { emit: [6, { type: "question-request", requestId: "q-1", questions: [{ id: "0", question: "Which one?", options: [{ label: "A" }, { label: "B" }] }] }] },
    { until: (_state, runs) => JSON.stringify(runs).includes("q-1") },
    { call: ["agent:answer-question", [{ chatId: chat(6), requestId: "q-none", answers: { 0: ["A"] }, summary: "A" }]] },
    { call: ["agent:answer-question", [{ chatId: chat(99), requestId: "q-1", answers: { 0: ["A"] }, summary: "A" }]] },
    { call: ["agent:answer-question", [{ chatId: chat(6), requestId: "q-1", answers: { 0: ["A"] }, summary: "A" }]] },
    { call: ["agent:answer-question", [{ chatId: chat(6), requestId: "q-1", answers: { 0: ["B"] }, summary: "B" }]] },
    { state: true },
    { call: ["chat:git-note", [chat(6), "Pushed the branch"]] },
    { state: true },
    { emit: [6, { type: "turn-completed" }] },
    { idle: true },
    { call: ["chat:git-note", [chat(1), "Created a pull request"]] },
    { call: ["chat:git-note", [chat(99), "Nobody reads this"]] },
    { call: ["chat:git-note", [chat(1), 7]] },
    { call: ["chat:git-note", [`${path.join(alpha, "nope")}#1`, "Elsewhere"]] },
    { state: true },
    { call: ["chat:archive-subagent", [alpha, 4, "sa-done", true]] },
    { call: ["chat:archive-subagent", [alpha, 4, "sa-done", true]] },
    { call: ["chat:archive-subagent", [alpha, 4, "sa-run", "yes"]] },
    { call: ["chat:archive-subagent", [alpha, 4, "missing", true]] },
    { call: ["chat:archive-subagent", [alpha, 1, "sa-done", true]] },
    { call: ["chat:archive-subagent", [alpha, 99, "sa-done", true]] },
    { call: ["chat:archive-subagent", [path.join(alpha, "nope"), 4, "sa-done", true]] },
    { state: true },
    { call: ["chat:archive-subagent", [alpha, 4, "sa-done", false]] },
    { call: ["chat:patch", [alpha, 1, { title: "Renamed" }]] },
    { call: ["chat:patch", [alpha, 1, { title: "Renamed" }]] },
    { call: ["chat:patch", [alpha, 1, { unread: true }]] },
    { call: ["chat:patch", [alpha, 1, { kept: true }]] },
    { call: ["chat:patch", [alpha, 1, { suggestion: null, nonsense: 1 }]] },
    { call: ["chat:patch", [alpha, 1, {}]] },
    { call: ["chat:patch", [alpha, 1, null]] },
    { call: ["chat:patch", [alpha, 99, { title: "Nobody" }]] },
    { call: ["chat:patch", [path.join(alpha, "nope"), 1, { title: "Elsewhere" }]] },
    { state: true },
    { call: ["chat:patch", [alpha, 2, { done: true }]] },
    { state: true },
    { call: ["chat:patch", [alpha, 2, { done: false }]] },
    { call: ["chat:patch", [alpha, 7, { archived: false }]] },
    { state: true },
    { call: send(6, "Run then archive", "cm-send-6c"), quiet: true },
    { call: ["chat:patch", [alpha, 6, { archived: true }]], quiet: true },
    { idle: true },
    { state: true },
  ];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const TIME = /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
function normalize(value, key) {
  if (Array.isArray(value)) return value.map((item) => normalize(item, key === "clientMessageIds" ? "clientMessageId" : undefined));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, normalize(item, name)]));
  if (typeof value === "number" && value > 1.7e12 && value < 4.2e12) return "<ms>";
  if (typeof value === "string" && TIME.test(value) && !value.startsWith("2099")) return "<time>";
  if (key === "turnId" && value != null) return "<turn>";
  if (key === "epoch" || key === "version") return "<n>";
  if (["sendId", "clientMessageId", "assignmentId"].includes(key) && typeof value === "string" && UUID.test(value)) return "<uuid>";
  return value;
}

function resolve(args, state) {
  return args.map((arg) => {
    if (arg?.$send) return state.sessions[arg.$send]?.limitResume?.sendId ?? "";
    if (arg?.$source) return state.sessions[arg.$source]?.limitTurn?.sourceMessageId ?? 0;
    return arg;
  });
}

const RECORDED = new Set(["project:state", "accounts:changed", "linked:changed"]);
async function run(layout, client, emit, clock) {
  const events = [];
  client.on("event", (event) => events.push(event));
  const cases = [];
  const runs = async () => Object.keys((await client.call("chat:runs", [])).runs ?? {}).length;
  for (const step of scenario(layout.alpha)) {
    if (step.emit) {
      const event = typeof step.emit[1] === "function" ? step.emit[1]() : step.emit[1];
      await emit(`${layout.alpha}#${step.emit[0]}`, event);
      continue;
    }
    if (step.clock) {
      shift += step.clock;
      await clock(shift);
      continue;
    }
    if (step.until) {
      const until = Date.now() + 10000;
      while (!step.until((await client.call("state:read", [layout.alpha])).state, (await client.call("chat:runs", [])).runs)) {
        assert(Date.now() < until, `the state never showed ${step.until}`);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      continue;
    }
    if (step.idle) {
      const until = Date.now() + 30000;
      while (await runs()) {
        assert(Date.now() < until, "a turn never ended");
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      continue;
    }
    if (step.state) {
      const state = await client.call("state:read", [layout.alpha]);
      cases.push({ state: normalize(state.state) });
      continue;
    }
    const [method, args] = step.call;
    const resolved = args.some((arg) => arg?.$send || arg?.$source) ? resolve(args, (await client.call("state:read", [layout.alpha])).state) : args;
    const from = events.length;
    let outcome;
    try {
      outcome = { result: (await client.call(method, resolved)) ?? null };
    } catch (error) {
      outcome = { error: { code: error.code, message: error.message } };
    }
    const channels = events
      .slice(from)
      .map((event) => event.channel)
      .filter((channel) => RECORDED.has(channel));
    cases.push({ method, args: normalize(args), ...normalize(outcome), ...(step.quiet ? {} : { channels }) });
  }
  return cases;
}

async function nodeRun(layout, out) {
  cleanEnvironment(layout);
  const { browserOwnerToken, OWNER_VARIABLE } = require(path.join(repo, "packages/core/src/browser-owner.cjs"));
  const { startDaemon } = require(path.join(repo, "apps/daemon/src/server.cjs"));
  const { connect } = require(path.join(repo, "apps/daemon/src/client.cjs"));
  const sessions = [];
  const ticks = [];
  let started = 0;
  const createSession = (provider, options) => {
    const answered = new Set();
    const session = {
      provider,
      options,
      turnActive: false,
      closed: false,
      async startTurn() {
        session.turnActive = true;
        started += 1;
        return { turnId: `turn-${started}`, steered: false };
      },
      async interrupt() {
        if (!session.turnActive) return;
        session.turnActive = false;
        options.emit({ type: "turn-cancelled" });
      },
      async setPermissionMode() {},
      async answerQuestion(requestId) {
        if (answered.has(requestId)) return false;
        answered.add(requestId);
        return true;
      },
      async close() {
        session.closed = true;
      },
    };
    sessions.push(session);
    return session;
  };
  const daemon = await startDaemon({
    dataDir: layout.dataDir,
    version: "cp4b-differential",
    homeDir: layout.home,
    runtimeOptions: {
      cwd: "/",
      chatsHome: layout.chatsHome,
      worktreeRoot: layout.worktreeRoot,
      registryRoots: [],
      titleModels: {},
      createSession,
      agentCli: async (provider) => (provider === "claude" ? { command: layout.claude } : { command: null }),
      limitResume: {
        now,
        timers: {
          setInterval: (tick) => {
            ticks.push(tick);
            return { unref() {} };
          },
          clearInterval() {},
        },
      },
    },
  });
  const client = await connect({ dataDir: layout.dataDir });
  try {
    const cases = await run(
      layout,
      client,
      async (chatId, event) => {
        const live = () => sessions.findLast((item) => !item.closed && item.turnActive && item.options.env?.[OWNER_VARIABLE] === browserOwnerToken(chatId));
        const until = Date.now() + 10000;
        while (!live()) {
          assert(Date.now() < until, `no running agent session for ${chatId}`);
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const session = live();
        if (/^turn-(completed|failed|cancelled)$/.test(event.type)) session.turnActive = false;
        session.options.emit(event);
      },
      async () => {
        for (const tick of ticks) tick();
      },
    );
    fs.writeFileSync(out, JSON.stringify(cases, null, 2));
  } finally {
    client.close();
    await daemon.close();
  }
}

async function clientRun(layout, out) {
  const { connect } = require(path.join(repo, "apps/daemon/src/client.cjs"));
  const answers = readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const client = await connect({ dataDir: layout.dataDir });
  try {
    const answered = async (line) => {
      process.stdout.write(`${line}\n`);
      const { value } = await answers.next();
      assert.equal(value, "OK");
    };
    const cases = await run(
      layout,
      client,
      (chatId, event) => answered(`EMIT ${JSON.stringify({ chatId, event })}`),
      (ms) => answered(`CLOCK ${ms}`),
    );
    fs.writeFileSync(out, JSON.stringify(cases, null, 2));
  } finally {
    client.close();
  }
  process.stdout.write("DONE\n");
}

function compare(aFile, bFile) {
  const a = JSON.parse(fs.readFileSync(aFile, "utf8"));
  const b = JSON.parse(fs.readFileSync(bFile, "utf8"));
  assert.equal(a.length, b.length, "different case counts");
  const differences = [];
  let events = 0;
  a.forEach((left, index) => {
    events += left.channels?.length ?? 0;
    try {
      assert.deepStrictEqual(b[index], left);
    } catch {
      differences.push({ index, node: left, rust: b[index] });
    }
  });
  if (differences.length) {
    console.error(JSON.stringify(differences, null, 2));
    process.exitCode = 1;
  }
  console.log(
    JSON.stringify({
      cases: a.length,
      calls: a.filter((item) => item.method).length,
      states: a.filter((item) => item.state).length,
      events,
      differences: differences.length,
    }),
  );
}

async function rollback(layout, out) {
  const env = { PATH: process.env.PATH, HOME: layout.home, GIT_CONFIG_NOSYSTEM: "1" };
  const child = spawn(
    process.execPath,
    [
      path.join(repo, "apps/daemon/src/cli.cjs"),
      "serve",
      "--data-dir",
      layout.dataDir,
      "--app-version",
      "cp4b-rollback",
      "--cwd",
      "/",
      "--chats-home",
      layout.chatsHome,
      "--worktree-root",
      layout.worktreeRoot,
    ],
    { env, stdio: ["ignore", "pipe", "pipe"] },
  );
  const exited = once(child, "exit");
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-8192)));
  const lines = readline.createInterface({ input: child.stdout });
  const ready = await Promise.race([
    once(lines, "line").then(([line]) => JSON.parse(line)),
    exited.then(([code]) => Promise.reject(new Error(`Node exited ${code}: ${stderr}`))),
  ]);
  assert.equal(ready.status, "ready");
  const { connect } = require(path.join(repo, "apps/daemon/src/client.cjs"));
  const client = await connect({ dataDir: layout.dataDir });
  const project = await client.call("project:read", [layout.alpha, { state: true }]);
  const accounts = JSON.parse(fs.readFileSync(path.join(layout.dataDir, "accounts", "accounts.json"), "utf8"));
  assert.deepEqual(await client.call("daemon:stop", []), { stopping: true });
  client.close();
  const [code] = await exited;
  assert.equal(code, 0, stderr);
  fs.writeFileSync(out, JSON.stringify({ state: normalize(project.state), accounts }));
}

(async () => {
  if (command === "setup") return setup(first);
  if (command === "node") return nodeRun(layoutOf(first), second);
  if (command === "client") return clientRun(layoutOf(first), second);
  if (command === "compare") return compare(first, second);
  if (command === "rollback") return rollback(layoutOf(first), second);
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
