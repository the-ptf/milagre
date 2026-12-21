// The Node side of the CP5b agent tool differential (tests/cp5b_differential.rs drives it): a Chat's tools through
// command:list, command:describe and command:run on two throwaway Git Projects.
//
//   node cp5b-differential.cjs setup <isolation>          seed a throwaway profile and two Git Projects
//   node cp5b-differential.cjs node <isolation> <out>     run the scenario on this repo's Node daemon with fake agents
//   node cp5b-differential.cjs client <isolation> <out>   run it against the owner serving now (the Rust one); agent
//                                                        events go out as `EMIT <json>` lines, each answered `OK`
//   node cp5b-differential.cjs compare <a> <b>            both recordings answer, change and announce the same
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const { execFileSync } = require("node:child_process");

const repo = path.resolve(__dirname, "../../..");
const [command, first, second] = process.argv.slice(2);
const DATE = Date.parse("2026-11-01T10:00:00.000Z");
const SERVED = require("../src/agent_tools.json").tools.map((tool) => tool.name);
const CP5B = [
  "linked_overview",
  "tasks_set",
  "task_update",
  "tasks_read",
  "phase_set",
  "project_list",
  "worktree_list",
  "chat_list",
  "chat_read",
  "chat_search",
  "chat_create",
  "chat_stop",
  "chat_update",
];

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
    beta: path.join(root, "beta"),
  };
}

function alphaState(project) {
  const message = (id, session, role, body) => ({ id, session_id: session, role, body, createdAt: DATE + id * 1000 });
  return {
    next_id: 60,
    worktrees: { 1: { id: 1, path: project, name: "alpha" } },
    sessions: {
      1: { id: 1, worktree_id: 1, title: "Main", provider: "claude", model: "m" },
      2: { id: 2, worktree_id: 1, title: "Codex", provider: "codex", model: "x", permissionMode: "full" },
      3: { id: 3, worktree_id: 1, title: "Old", provider: "claude", model: "m", archived: true },
      4: { id: 4, worktree_id: 1, title: "Sub", provider: "claude", model: "m", parent: 1 },
      5: { id: 5, worktree_id: 9, title: "Lost Worktree", provider: "claude" },
      6: {
        id: 6,
        worktree_id: 1,
        title: "Queued",
        provider: "claude",
        model: "m",
        queueHeld: true,
        queued: [{ id: "q1", body: "later please", provider: "claude", model: "m", queuedAt: DATE, clientMessageId: "cq-1", images: [], files: [] }],
      },
      7: { id: 7, worktree_id: 1, title: "Statused", provider: "claude", model: "m", status: "ready", snoozed_until: DATE + 9e9, done_at: DATE },
      8: {
        id: 8,
        worktree_id: 1,
        title: "Background",
        provider: "claude",
        model: "m",
        subagents: [{ id: "bg", background: true, status: "running", description: "Long job" }],
      },
      9: { id: 9, worktree_id: 1, generatedTitle: "Named by model", provider: "claude", model: "m" },
      10: {
        id: 10,
        worktree_id: 1,
        title: "Planned",
        provider: "claude",
        model: "m",
        plan: { source: "milagre", tasks: [{ id: "1", title: "Old task", status: "pending" }], phases: [{ phase: "plan", at: DATE }], updatedAt: DATE },
      },
      11: { id: 11, worktree_id: 1, title: "Advised", provider: "codex", model: "x", subagents: [{ id: "adv", source: "milagre-advisor", status: "running" }] },
    },
    messages: [
      message(1, 1, "user", "Earlier question"),
      message(2, 1, "assistant", "Earlier answer"),
      message(3, 2, "user", "Codex question"),
      message(4, 2, "assistant", "Codex answer with details"),
      message(5, 3, "user", "Archived question"),
      message(6, 3, "assistant", "Archived answer"),
      message(7, 9, "user", "Unanswered thing"),
    ],
  };
}

function betaState(project) {
  return {
    next_id: 5,
    worktrees: { 1: { id: 1, path: project, name: "beta" } },
    sessions: { 1: { id: 1, worktree_id: 1, title: "Beta chat", provider: "claude", model: "m" } },
    messages: [{ id: 1, session_id: 1, role: "user", body: "Beta answer here", createdAt: DATE }],
  };
}

const gitEnv = (layout) => ({ PATH: process.env.PATH, HOME: layout.home, GIT_CONFIG_NOSYSTEM: "1" });

async function setup(rootArg) {
  const layout = layoutOf(rootArg);
  for (const folder of [layout.dataDir, layout.home, layout.alpha, layout.beta, path.join(layout.dataDir, "local-mcp")])
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const { saveProjectState } = require(path.join(repo, "packages/core/src/project-store.cjs"));
  for (const [folder, state] of [
    [layout.alpha, alphaState(layout.alpha)],
    [layout.beta, betaState(layout.beta)],
  ]) {
    fs.writeFileSync(path.join(folder, "a.txt"), "alpha\n");
    const git = (args) => execFileSync("git", ["-C", folder, ...args], { env: gitEnv(layout), stdio: "pipe" });
    git(["init", "-q", "-b", "main"]);
    git(["-c", "user.name=t", "-c", "user.email=t@example.test", "add", "a.txt"]);
    git(["-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-qm", "seed"]);
    await saveProjectState(folder, state);
  }
  const at = new Date(DATE).toISOString();
  const entry = (folder, name) => ({ id: path.join(folder, ".git"), path: folder, name, position: null, openedAt: at });
  fs.writeFileSync(
    path.join(layout.dataDir, "recent-projects.json"),
    JSON.stringify([
      { path: layout.alpha, name: "alpha", openedAt: at },
      { path: layout.beta, name: "beta", openedAt: at },
    ]),
  );
  fs.writeFileSync(
    path.join(layout.dataDir, "project-registry.json"),
    JSON.stringify({ scanned: true, projects: [entry(layout.alpha, "alpha"), entry(layout.beta, "beta")], links: [] }, null, 2),
  );
  fs.writeFileSync(path.join(layout.dataDir, "local-mcp", "chat-grants.json"), JSON.stringify({ [`${layout.alpha}#4`]: [layout.beta] }), { mode: 0o600 });
  console.log(JSON.stringify(layout));
}

function cleanEnvironment(layout) {
  for (const name of Object.keys(process.env))
    if (/^(ELECTRON_|MILAGRE_|CLAUDE_|CODEX_|ANTHROPIC_|OPENAI_|GEMINI_|GOOGLE_|GIT_)/.test(name) || /TOKEN|SECRET|API_KEY|PASSWORD/.test(name))
      delete process.env[name];
  process.env.HOME = layout.home;
  process.env.GIT_CONFIG_NOSYSTEM = "1";
}

function scenario({ root, alpha, beta }) {
  const chat = (id, project = alpha) => `${project}#${id}`;
  const list = (chatId) => ({ call: ["command:list", [{ chatId }]], list: true });
  const describe = (chatId, name) => ({ call: ["command:describe", [{ chatId, name }]] });
  const run = (caller, name, input) => ({ call: ["command:run", [{ chatId: chat(caller), name, input }]] });
  const tool = (name, input) => run(1, name, input);
  const send = (session, body, id) => [
    "chat:send",
    [{ projectPath: alpha, sessionId: session, provider: "claude", model: "m", body, prompt: body, images: [], files: [], clientMessageId: id }],
  ];
  return [
    { call: ["project:read", [alpha, { state: true }]], quiet: true },
    { call: ["project:read", [beta, { state: true }]], quiet: true },
    { call: ["command:list", []] },
    { call: ["command:list", [{}]] },
    { call: ["command:list", [{ chatId: 7 }]] },
    list("nope"),
    list(`${alpha}#x`),
    list(chat(99)),
    list(chat(1, beta)),
    list(`${alpha}/#1`),
    list(`${alpha}//#1`),
    list(chat(3)),
    list(chat(1)),
    describe(chat(1)),
    describe(chat(1), ""),
    describe(chat(1), 5),
    describe(chat(1), "nope"),
    describe(chat(3), "chat_list"),
    ...SERVED.map((name) => describe(chat(1), name)),
    { call: ["command:run", [{ chatId: chat(1) }]] },
    run(1, "nope", {}),
    run(3, "chat_list", { projectPath: alpha }),
    tool("linked_overview"),
    tool("linked_overview", { extra: 1 }),
    tool("tasks_read", null),
    tool("tasks_read", {}),
    tool("tasks_set", {}),
    tool("tasks_set", { tasks: "x" }),
    tool("tasks_set", { tasks: [{ title: "" }] }),
    tool("tasks_set", { tasks: [{ title: "a", status: "nope" }] }),
    tool("tasks_set", {
      tasks: [
        {
          title: "  Build  ",
          children: [
            { title: "Schema", status: "completed" },
            { id: "x", title: "Parser", activeForm: "Parsing" },
          ],
        },
        { title: "Ship" },
      ],
    }),
    { state: true },
    tool("tasks_read", {}),
    tool("task_update", { id: "x", status: "in_progress" }),
    tool("task_update", { id: "1", status: "completed" }),
    tool("task_update", { id: "zz", title: "No" }),
    tool("task_update", { id: "2", title: " Ship it ", activeForm: "Shipping" }),
    tool("task_update", {}),
    tool("tasks_set", {
      tasks: [
        { id: "a", title: "One" },
        { id: "a", title: "Two" },
      ],
    }),
    tool("tasks_set", { tasks: [{ title: "L1", children: [{ title: "L2", children: [{ title: "L3", children: [{ title: "L4" }] }] }] }] }),
    tool("phase_set", { phase: "build" }),
    tool("phase_set", { phase: "build" }),
    tool("phase_set", { phase: "shipping" }),
    tool("phase_set", { phase: "test" }),
    run(10, "task_update", { id: "1", status: "completed" }),
    run(10, "tasks_set", { tasks: [{ id: "1", title: "Old task kept" }, { title: "New" }] }),
    run(4, "task_update", { id: "1" }),
    run(4, "phase_set", { phase: "review" }),
    { state: true },
    tool("project_list", {}),
    run(4, "project_list", {}),
    tool("worktree_list", { projectPath: alpha }),
    tool("worktree_list", {}),
    tool("worktree_list", { projectPath: `${alpha}/` }),
    tool("worktree_list", { projectPath: path.join(root, "nowhere") }),
    run(2, "worktree_list", { projectPath: beta }),
    run(4, "worktree_list", { projectPath: beta }),
    tool("chat_list", { projectPath: alpha }),
    tool("chat_list", { projectPath: alpha, worktreeId: 1 }),
    tool("chat_list", { projectPath: alpha, worktreeId: 9 }),
    tool("chat_list", { projectPath: alpha, worktreeId: "1" }),
    run(4, "chat_list", { projectPath: beta }),
    tool("chat_read", { projectPath: alpha, chatId: chat(1) }),
    tool("chat_read", { projectPath: alpha, chatId: chat(1), limit: 1 }),
    tool("chat_read", { projectPath: alpha, chatId: chat(1), limit: 0 }),
    tool("chat_read", { projectPath: alpha, chatId: chat(6) }),
    tool("chat_read", { projectPath: alpha, chatId: chat(3) }),
    tool("chat_read", { projectPath: alpha, chatId: chat(8) }),
    tool("chat_read", { projectPath: alpha, chatId: chat(11) }),
    tool("chat_read", { projectPath: alpha, chatId: chat(99) }),
    tool("chat_read", { projectPath: alpha, chatId: chat(1, beta) }),
    tool("chat_read", { projectPath: alpha, chatId: `${alpha}#x` }),
    tool("chat_read", { projectPath: alpha }),
    tool("chat_search", { projectPath: alpha, query: "answer" }),
    tool("chat_search", { projectPath: alpha, query: "  answer  ", archived: true }),
    tool("chat_search", { projectPath: alpha, query: "answer", limit: 1 }),
    tool("chat_search", { projectPath: alpha, query: "   " }),
    tool("chat_search", { projectPath: alpha, query: "zzzz" }),
    run(4, "chat_search", { projectPath: beta, query: "answer" }),
    tool("chat_update", { projectPath: alpha, chatId: chat(9) }),
    tool("chat_update", { projectPath: alpha, chatId: chat(9), title: "  Renamed by agent  " }),
    tool("chat_update", { projectPath: alpha, chatId: chat(9), title: "" }),
    tool("chat_update", { projectPath: alpha, chatId: chat(7), archived: true }),
    tool("chat_update", { projectPath: alpha, chatId: chat(3), archived: false, title: "Back again" }),
    tool("chat_update", { projectPath: alpha, chatId: chat(99), title: "x" }),
    { state: true },
    tool("chat_create", { projectPath: alpha, worktreeId: 1 }),
    tool("chat_create", { projectPath: alpha, worktreeId: 1, requestId: "" }),
    tool("chat_create", { projectPath: alpha, worktreeId: 1, requestId: "r1" }),
    tool("chat_create", { projectPath: alpha, worktreeId: 1, requestId: "r1" }),
    tool("chat_create", { projectPath: alpha, worktreeId: 2, requestId: "r1" }),
    tool("chat_create", { projectPath: alpha, worktreeId: 9, requestId: "r2" }),
    tool("chat_create", { projectPath: alpha, worktreeId: 9, requestId: "r2" }),
    run(2, "chat_create", { projectPath: alpha, worktreeId: 1, requestId: "r1" }),
    run(4, "chat_create", { projectPath: beta, worktreeId: 1, requestId: "b1" }),
    run(4, "chat_create", { projectPath: path.join(root, "nowhere"), worktreeId: 1, requestId: "b2" }),
    { state: true },
    { state: beta },
    { disk: true },
    { chmod: ["chat-grants.json", 0o644] },
    run(4, "project_list", {}),
    run(4, "chat_list", { projectPath: beta }),
    { chmod: ["chat-grants.json", 0o600] },
    { chmod: ["operations.json", 0o640] },
    tool("chat_create", { projectPath: alpha, worktreeId: 1, requestId: "r1" }),
    { chmod: ["operations.json", 0o600] },
    tool("chat_create", { projectPath: alpha, worktreeId: 1, requestId: "r1" }),
    run(3, "linked_overview", {}),
    run(7, "linked_overview", {}),
    tool("chat_stop", { projectPath: alpha, chatId: chat(2) }),
    { call: send(4, "Run for a while", "cm-1"), quiet: true },
    { emit: [4, { type: "session-started", nativeId: "native-4" }] },
    tool("chat_list", { projectPath: alpha, worktreeId: 1 }),
    tool("chat_read", { projectPath: alpha, chatId: chat(4), limit: 2 }),
    tool("chat_update", { projectPath: alpha, chatId: chat(4), archived: true }),
    tool("chat_stop", { projectPath: alpha, chatId: chat(4) }),
    { emit: [4, { type: "turn-cancelled" }] },
    { idle: true },
    tool("chat_stop", { projectPath: alpha, chatId: chat(4) }),
    tool("chat_read", { projectPath: alpha, chatId: chat(4) }),
    { state: true },
    tool("chat_update", { projectPath: alpha, chatId: chat(1), archived: true }),
    tool("chat_list", { projectPath: alpha }),
    { state: true },
  ];
}

const TIME = /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CARD = /^mcp-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function normalize(value, key) {
  if (Array.isArray(value)) return value.map((item) => normalize(item));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, normalize(item, name)]));
  if (typeof value === "number" && value > 1.7e12 && value < 4.2e12 && value !== DATE + 9e9) return "<ms>";
  if (typeof value === "string" && TIME.test(value) && !value.startsWith("2099")) return "<time>";
  if (typeof value === "string" && UUID.test(value)) return "<uuid>";
  if (typeof value === "string" && CARD.test(value)) return "mcp-<uuid>";
  if (key === "turnId" && value != null) return "<turn>";
  if (["epoch", "version", "revision", "dev", "ino"].includes(key)) return "<n>";
  return value;
}

// A tool's JSON text compares as the value it holds.
function parsedResult(result) {
  if (!result || typeof result.text !== "string") return result;
  try {
    return { ...result, text: JSON.parse(result.text) };
  } catch {
    return result;
  }
}

async function run(layout, client, emit, { steps = scenario(layout), served = SERVED, observe } = {}) {
  const events = [];
  // A project:state repeating the state clients already have (Node's diff refresh, at times of its own) isn't news.
  const announced = new Map();
  const known = (state) => {
    const copy = structuredClone(state);
    for (const worktree of Object.values(copy.worktrees ?? {})) delete worktree.diff;
    return JSON.stringify(copy);
  };
  client.on("event", (event) => {
    observe?.(event);
    if (event.channel === "agent:event" && event.payload?.state) announced.set(event.payload.chatId.replace(/#[^#]*$/, ""), known(event.payload.state));
    if (event.channel === "project:state" && event.payload?.state) {
      const text = known(event.payload.state);
      if (text === announced.get(event.payload.path)) return;
      announced.set(event.payload.path, text);
    }
    events.push(event);
  });
  const cases = [];
  const runs = async () => Object.keys((await client.call("chat:runs", [])).runs ?? {}).length;
  const until = async (done, what) => {
    const deadline = Date.now() + 30000;
    while (!(await done())) {
      assert(Date.now() < deadline, what);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const pending = new Map();
  const answered = new Set();
  const channelsOf = (window) => {
    const carried = new Set(window.filter((event) => event.channel === "agent:event" && event.payload.state).map((event) => known(event.payload.state)));
    return [
      ...new Set(
        window
          .filter((event) => !(event.channel === "project:state" && carried.has(known(event.payload.state))))
          .map((event) => (event.channel === "agent:event" ? `agent:event:${event.payload.event.type}${event.payload.state ? "+state" : ""}` : event.channel))
          .filter((channel) => channel === "project:state" || channel.startsWith("agent:event:")),
      ),
    ].sort();
  };
  const settle = async (promise) => {
    try {
      return { result: await promise };
    } catch (error) {
      return { error: { code: error.code, message: error.message } };
    }
  };
  for (const step of steps) {
    if (step.start) {
      const [method, args] = step.start;
      pending.set(step.as, { method, args, post: step.post, from: events.length, outcome: settle(client.call(method, args)) });
      continue;
    }
    if (step.finish) {
      const { method, args, post, from, outcome } = pending.get(step.finish);
      pending.delete(step.finish);
      const settled = await outcome;
      if (settled.result !== undefined && method === "command:run") settled.result = parsedResult(post ? post(settled.result) : settled.result);
      if (settled.result === undefined && !settled.error) settled.result = null;
      const channels = channelsOf(events.slice(from)).filter((channel) => !(step.saves && channel === "project:state"));
      cases.push({ method, args: normalize(args), ...normalize(settled), channels });
      continue;
    }
    if (step.card) {
      const { chatId, decision } = step.card;
      let card;
      await until(async () => {
        await client.call("chat:runs", []);
        card = events.find(
          (event) =>
            event.channel === "agent:event" &&
            event.payload.chatId === chatId &&
            event.payload.event.type === "permission-request" &&
            event.payload.event.tool === "Milagre" &&
            !answered.has(event.payload.event.requestId),
        );
        return Boolean(card);
      }, "no approval card appeared");
      if (!step.card.keep) answered.add(card.payload.event.requestId);
      const { type: _type, ...shown } = card.payload.event;
      const outcome = decision === undefined ? { result: "unanswered" } : await settle(client.call("agent:respond-permission", [{ chatId, requestId: card.payload.event.requestId, decision }]));
      cases.push({ card: normalize(shown), ...normalize(outcome) });
      continue;
    }
    if (step.emit) {
      const chatId = typeof step.emit[0] === "string" ? step.emit[0] : `${layout.alpha}#${step.emit[0]}`;
      const from = events.length;
      await emit(chatId, step.emit[1], step.provider ?? "claude");
      await until(async () => {
        await client.call("chat:runs", []);
        return events
          .slice(from)
          .some((event) => event.channel === "agent:event" && event.payload.chatId === chatId && event.payload.event.type === step.emit[1].type);
      }, "an agent event was never announced");
      continue;
    }
    if (step.idle) {
      await until(async () => !(await runs()), "a turn never ended");
      continue;
    }
    if (step.state) {
      const { state } = await client.call("state:read", [step.state === true ? layout.alpha : step.state]);
      for (const worktree of Object.values(state.worktrees ?? {})) delete worktree.diff;
      cases.push({ state: normalize(state) });
      continue;
    }
    if (step.chmod) {
      fs.chmodSync(path.join(layout.dataDir, "local-mcp", step.chmod[0]), step.chmod[1]);
      continue;
    }
    if (step.disk) {
      const file = path.join(layout.dataDir, "local-mcp", "operations.json");
      const grants = path.join(layout.dataDir, "local-mcp", "chat-grants.json");
      cases.push({
        disk: {
          operations: fs.existsSync(file) ? { body: JSON.parse(fs.readFileSync(file, "utf8")), mode: (fs.statSync(file).mode & 0o777).toString(8) } : null,
          grants: fs.readFileSync(grants, "utf8"),
          directory: (fs.statSync(path.dirname(file)).mode & 0o777).toString(8),
        },
      });
      continue;
    }
    const [method, args] = step.call;
    const from = events.length;
    let outcome;
    try {
      let result = await client.call(method, args);
      if (method === "project:read") announced.set(args[0], known(result.state));
      if (step.list) result = { served: result.filter((tool) => served.includes(tool.name)) };
      outcome = { result: method === "command:run" ? parsedResult(step.post ? step.post(result) : result) : (result ?? null) };
    } catch (error) {
      outcome = { error: { code: error.code, message: error.message } };
    }
    // Which channels (and agent event types) a command announced on, not how often. The Rust owner admits a Project
    // to its Chat host at the first Chat write, which also announces the state that write's agent event carries.
    const channels = channelsOf(events.slice(from));
    cases.push({ method, args: normalize(args), ...normalize(outcome), ...(step.quiet ? {} : { channels }) });
  }
  return cases;
}

async function nodeRun(layout, out, plan = {}) {
  cleanEnvironment(layout);
  const { browserOwnerToken, OWNER_VARIABLE } = require(path.join(repo, "packages/core/src/browser-owner.cjs"));
  const { startDaemon } = require(path.join(repo, "apps/daemon/src/server.cjs"));
  const { connect } = require(path.join(repo, "apps/daemon/src/client.cjs"));
  const sessions = [];
  const interrupts = [];
  const createSession = (provider, options) => {
    const session = {
      provider,
      options,
      turnActive: false,
      closed: false,
      async startTurn() {
        session.turnActive = true;
        return { turnId: `turn-${sessions.length}`, steered: false };
      },
      async interrupt() {
        if (session.turnActive) interrupts.push(provider);
      },
      async setPermissionMode() {},
      async close() {
        session.closed = true;
      },
    };
    plan.decorate?.(session, options);
    sessions.push(session);
    return session;
  };
  const daemon = await startDaemon({
    dataDir: layout.dataDir,
    version: "cp5b-differential",
    homeDir: layout.home,
    runtimeOptions: { cwd: "/", chatsHome: layout.chatsHome, worktreeRoot: layout.worktreeRoot, registryRoots: [], createSession, ...plan.runtimeOptions },
  });
  const client = await connect({ dataDir: layout.dataDir });
  try {
    const cases = await run(
      layout,
      client,
      async (chatId, event) => {
        const turning = () => sessions.findLast((item) => !item.closed && item.turnActive && item.options.env?.[OWNER_VARIABLE] === browserOwnerToken(chatId));
        const deadline = Date.now() + 10000;
        while (!turning()) {
          assert(Date.now() < deadline, `no running agent session for ${chatId}`);
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const session = turning();
        if (/^turn-(completed|failed|cancelled)$/.test(event.type)) session.turnActive = false;
        session.options.emit(event);
      },
      plan,
    );
    fs.writeFileSync(out, JSON.stringify({ cases, interrupts: interrupts.length }, null, 2));
  } finally {
    client.close();
    await daemon.close();
  }
}

async function clientRun(layout, out, plan = {}) {
  const { connect } = require(path.join(repo, "apps/daemon/src/client.cjs"));
  const answers = readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const client = await connect({ dataDir: layout.dataDir });
  try {
    const cases = await run(
      layout,
      client,
      async (chatId, event, provider) => {
        process.stdout.write(`EMIT ${JSON.stringify({ chatId, event, provider })}\n`);
        assert.equal((await answers.next()).value, "OK");
      },
      plan,
    );
    fs.writeFileSync(out, JSON.stringify({ cases }, null, 2));
  } finally {
    client.close();
  }
  process.stdout.write("DONE\n");
}

function compare(aFile, bFile) {
  const a = JSON.parse(fs.readFileSync(aFile, "utf8"));
  const b = JSON.parse(fs.readFileSync(bFile, "utf8"));
  assert.equal(a.cases.length, b.cases.length, "different case counts");
  const differences = [];
  a.cases.forEach((left, index) => {
    try {
      assert.deepStrictEqual(b.cases[index], left);
    } catch {
      differences.push({ index, node: left, rust: b.cases[index] });
    }
  });
  if (a.interrupts !== b.interrupts) differences.push({ interrupts: true, node: a.interrupts, rust: b.interrupts });
  if (differences.length) {
    console.error(JSON.stringify(differences, null, 2));
    process.exitCode = 1;
  }
  const kind = (item) => (item.method === "command:run" ? `run ${item.args[0]?.name ?? "-"}` : (item.method ?? "state"));
  const counts = {};
  for (const item of a.cases) counts[kind(item)] = (counts[kind(item)] ?? 0) + 1;
  console.log(
    JSON.stringify({ cases: a.cases.length, runs: a.cases.filter((item) => item.method === "command:run").length, counts, differences: differences.length }),
  );
}

module.exports = { CP5B, DATE, alphaState, betaState, cleanEnvironment, clientRun, compare, gitEnv, layoutOf, nodeRun, normalize, parsedResult, setup };

if (require.main === module)
  (async () => {
    if (command === "setup") return setup(first);
    if (command === "node") return nodeRun(layoutOf(first), second);
    if (command === "client") return clientRun(layoutOf(first), second);
    if (command === "compare") return compare(first, second);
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
