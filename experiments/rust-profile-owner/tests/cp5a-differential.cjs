// The Node side of the CP5a differential (tests/cp5a_differential.rs drives it): native turn records, Chat titles,
// turn defaults and checkpoints on a throwaway Git Project.
//
//   node cp5a-differential.cjs setup <isolation>          seed a throwaway profile and a Git Project
//   node cp5a-differential.cjs node <isolation> <out>     run the scenario on this repo's Node daemon with fake agents
//   node cp5a-differential.cjs client <isolation> <out>   run it against the owner serving now (the Rust one); agent
//                                                        events go out as `EMIT <json>` lines, each answered `OK`
//   node cp5a-differential.cjs compare <a> <b>            both recordings answer, change and write the same
//   node cp5a-differential.cjs rollback <isolation> <out> Node reopens the profile and reads the checkpoints back
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const { spawn, execFileSync } = require("node:child_process");
const { once } = require("node:events");
const { isDeepStrictEqual } = require("node:util");

const repo = path.resolve(__dirname, "../../..");
const { readDiffStat } = require(path.join(repo, "packages/core/src/diffstat.cjs"));
const [command, first, second] = process.argv.slice(2);
const DATE = Date.parse("2026-11-01T10:00:00.000Z");
const TOKEN = `ghp_${"Q".repeat(24)}`;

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
    cli: path.join(root, "bin", "agent"),
  };
}

function seed(project) {
  const message = (id, session, role, body) => ({ id, session_id: session, role, body, createdAt: DATE + id * 1000 });
  return {
    next_id: 50,
    worktrees: { 1: { id: 1, path: project, name: "alpha" } },
    sessions: {
      1: { id: 1, worktree_id: 1, title: "Main", provider: "claude", model: "m" },
      2: { id: 2, worktree_id: 1, title: "Codex", provider: "codex", model: "x" },
      3: { id: 3, worktree_id: 1, provider: "claude", model: "m" },
      4: { id: 4, worktree_id: 1, provider: "claude", model: "m" },
      5: { id: 5, worktree_id: 9, title: "Lost Worktree", provider: "claude" },
      6: { id: 6, worktree_id: 1, provider: "claude", titlePending: true },
      7: { id: 7, worktree_id: 1, title: "Shared", provider: "claude", readOnlyReason: "This shared Chat is read-only." },
    },
    messages: [
      message(1, 1, "user", "Earlier question"),
      message(2, 1, "assistant", "Earlier answer"),
      message(3, 2, "user", "Codex question"),
      message(4, 2, "assistant", "Codex answer"),
      message(5, 6, "user", "Left waiting for a title"),
    ],
  };
}

const gitEnv = (layout) => ({ PATH: process.env.PATH, HOME: layout.home, GIT_CONFIG_NOSYSTEM: "1" });
const git = (layout, args) => execFileSync("git", ["-C", layout.alpha, ...args], { env: gitEnv(layout), stdio: "pipe" });

async function setup(rootArg) {
  const layout = layoutOf(rootArg);
  for (const folder of [layout.dataDir, layout.home, layout.alpha, path.dirname(layout.cli)]) fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  fs.writeFileSync(layout.cli, '#!/bin/sh\nprintf \'{"loggedIn":true,"email":"x@example.test"}\\n\'\n', { mode: 0o755 });
  const files = {
    "a.txt": "alpha\n",
    "src/b.txt": "bee\n",
    1: "one\n",
    10: "ten\n",
    ".env": "SECRET=1\n",
    "key.txt": `token ${TOKEN}\n`,
    "notes.log": "log\n",
    ".milagre/checkpoint-ignore": "# generated logs\n*.log\n\n",
    ".gitignore": "ignored.txt\n",
    "ignored.txt": "not listed\n",
  };
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(layout.alpha, name)), { recursive: true });
    fs.writeFileSync(path.join(layout.alpha, name), body);
  }
  fs.chmodSync(path.join(layout.alpha, "10"), 0o755);
  git(layout, ["init", "-q", "-b", "main"]);
  git(layout, ["-c", "user.name=t", "-c", "user.email=t@example.test", "add", "a.txt", "src/b.txt", "1", ".gitignore"]);
  git(layout, ["-c", "user.name=t", "-c", "user.email=t@example.test", "commit", "-qm", "seed"]);
  const { saveProjectState } = require(path.join(repo, "packages/core/src/project-store.cjs"));
  await saveProjectState(layout.alpha, seed(layout.alpha));
  const at = new Date(DATE).toISOString();
  fs.writeFileSync(path.join(layout.dataDir, "recent-projects.json"), JSON.stringify([{ path: layout.alpha, name: "alpha", openedAt: at }]));
  fs.writeFileSync(
    path.join(layout.dataDir, "project-registry.json"),
    JSON.stringify({ scanned: true, projects: [{ id: layout.alpha, path: layout.alpha, name: "alpha", position: null, openedAt: at }], links: [] }, null, 2),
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

// The title a fake model gives: the provider, the system prompt's length and the end of the prompt it was sent, so a
// different prompt or system text shows as a different title. A prompt asking for it gets a reply that isn't JSON.
function fakeTitle(provider, system, prompt) {
  if (prompt.includes("INVALID")) return "no title here";
  return JSON.stringify({ title: `${provider} ${system.length}: ${prompt.replace(/\s+/g, " ").slice(-30).trim()}` });
}

function scenario(alpha) {
  const chat = (id) => `${alpha}#${id}`;
  const send = (session, body, id, extra = {}) => [
    "chat:send",
    [{ projectPath: alpha, sessionId: session, provider: session === 2 ? "codex" : "claude", model: session === 2 ? "x" : "m", body, prompt: body, images: [], files: [], clientMessageId: id, ...extra }],
  ];
  const turn = (session, body, id, extra, during = []) => [
    { call: send(session, body, id, extra), quiet: true },
    { emit: [session, { type: "session-started", nativeId: `native-${session}` }] },
    ...during,
    { emit: [session, { type: "turn-completed" }] },
    { idle: true },
    { diffed: true },
  ];
  const list = (id, save) => ({ call: ["checkpoint:list", [{ chatId: chat(id) }]], ...(save ? { save } : {}) });
  return [
    { call: ["project:read", [alpha, { state: true }]], quiet: true },
    { titled: true },
    { diffed: true },
    { state: true },
    { call: ["checkpoint:list", []] },
    { call: ["checkpoint:list", [null]] },
    { call: ["checkpoint:list", [{ chatId: 7 }]] },
    { call: ["checkpoint:list", [{ chatId: "nope" }]] },
    { call: ["checkpoint:list", [{ chatId: `${alpha}#x` }]] },
    { call: ["checkpoint:list", [{ chatId: `${path.join(alpha, "nope")}#1` }]] },
    { call: ["checkpoint:list", [{ chatId: chat(99) }]] },
    { call: ["checkpoint:list", [{ chatId: chat(5) }]] },
    list(1),
    { call: ["checkpoint:restore", [{ chatId: chat(7), token: "x", approved: true }]] },
    { call: ["checkpoint:preview", [{ chatId: chat(1), id: "not-a-checkpoint" }]] },
    { call: ["checkpoint:preview", [{ chatId: chat(1), id: "00000000-0000-4000-8000-000000000000" }]] },
    { call: ["checkpoint:restore", [{ chatId: chat(1), token: "x" }]] },
    { call: ["checkpoint:restore", [{ chatId: chat(1), token: "x", approved: true }]] },
    { call: ["checkpoint:rewind", [{ chatId: chat(1), messageId: "x" }]] },
    { call: ["checkpoint:rewind", [{ chatId: chat(1), messageId: 0 }]] },
    ...turn(1, "  Edit the files  ", "cm-1", { replies: "concise", tldrEnabled: true }, [
      { write: { "a.txt": "changed\n", "new.txt": "fresh\n", "src/b.txt": null, 1: "uno\n", "notes.log": "more log\n", ".env": "SECRET=2\n" } },
    ]),
    { state: true },
    list(1, "first"),
    { disk: true },
    { write: { "new.txt": "edited after\n" } },
    { call: ["checkpoint:preview", [{ chatId: chat(1), id: "$first.0.id" }]], save: "preview" },
    { call: ["checkpoint:preview", [{ chatId: chat(2), id: "$first.0.id" }]] },
    { call: ["checkpoint:restore", [{ chatId: chat(1), token: "$preview.token", approved: false }]] },
    { call: ["checkpoint:restore", [{ chatId: chat(1), token: "$preview.token", approved: true, decisions: { "0:a.txt": "restore" } }]] },
    {
      call: [
        "checkpoint:restore",
        [{ chatId: chat(1), token: "$preview.token", approved: true, decisions: { "0:1": "restore", "0:a.txt": "restore", "0:new.txt": "keep", "0:src/b.txt": "maybe" } }],
      ],
    },
    {
      call: [
        "checkpoint:restore",
        [{ chatId: chat(1), token: "$preview.token", approved: true, decisions: { "0:1": "restore", "0:a.txt": "restore", "0:new.txt": "keep", "0:src/b.txt": "restore", extra: "keep" } }],
      ],
    },
    {
      call: [
        "checkpoint:restore",
        [{ chatId: chat(1), token: "$preview.token", approved: true, decisions: { "0:1": "restore", "0:a.txt": "restore", "0:new.txt": "keep", "0:src/b.txt": "restore" } }],
      ],
    },
    { call: ["checkpoint:restore", [{ chatId: chat(1), token: "$preview.token", approved: true, decisions: {} }]] },
    { state: true },
    { disk: true },
    list(1, "second"),
    { call: ["checkpoint:preview", [{ chatId: chat(1), id: "$second.0.id" }]], save: "redo" },
    { write: { "a.txt": "touched\n" } },
    { call: ["checkpoint:restore", [{ chatId: chat(1), token: "$redo.token", approved: true, decisions: { "0:1": "restore", "0:a.txt": "restore", "0:src/b.txt": "restore" } }]] },
    { write: { "a.txt": "alpha\n" } },
    { call: ["checkpoint:preview", [{ chatId: chat(1), id: "$second.0.id" }]], save: "redo" },
    { call: ["checkpoint:restore", [{ chatId: chat(1), token: "$redo.token", approved: true, decisions: { "0:1": "keep", "0:a.txt": "keep", "0:src/b.txt": "keep" } }]] },
    { call: ["checkpoint:preview", [{ chatId: chat(1), id: "$second.0.id" }]], save: "redo" },
    { call: ["checkpoint:restore", [{ chatId: chat(1), token: "$redo.token", approved: true, decisions: { "0:1": "restore", "0:a.txt": "restore", "0:src/b.txt": "restore" } }]] },
    { state: true },
    { disk: true },
    ...turn(1, "Second edit", "cm-2", { permissionMode: "auto", replies: "normal", tldrEnabled: false }, [{ write: { "a.txt": "second\n", 10: "dix\n" } }]),
    { call: ["checkpoint:rewind", [{ chatId: chat(1), messageId: 9999 }]] },
    { call: ["checkpoint:rewind", [{ chatId: chat(1), messageId: 0 }]], save: "rewind" },
    {
      call: [
        "checkpoint:restore",
        [{ chatId: chat(1), token: "$rewind.token", approved: true, decisions: { "0:1": "restore", "0:10": "restore", "0:a.txt": "restore", "0:new.txt": "restore", "0:src/b.txt": "restore" } }],
      ],
    },
    { state: true },
    { disk: true },
    { call: send(2, "Codex turn", "cm-3"), quiet: true },
    { emit: [2, { type: "session-started", nativeId: "native-2" }] },
    { write: { "codex.txt": "from codex\n" } },
    { call: ["checkpoint:preview", [{ chatId: chat(1), id: "$first.0.id" }]] },
    { call: ["checkpoint:rewind", [{ chatId: chat(1), messageId: 0 }]] },
    { emit: [2, { type: "turn-completed" }] },
    { idle: true },
    { diffed: true },
    list(2),
    // A message queued behind a turn gets its own checkpoint, begun after the first one's end capture.
    { call: send(1, "Queue first", "cm-6"), quiet: true },
    { emit: [1, { type: "session-started", nativeId: "native-1" }] },
    { call: send(1, "Queue second", "cm-7", { delivery: "queue" }), quiet: true },
    { write: { "q.txt": "first\n" } },
    { emit: [1, { type: "turn-completed" }] },
    { queueStarted: 1 },
    { emit: [1, { type: "session-started", nativeId: "native-1" }] },
    { write: { "q.txt": "second\n" } },
    { emit: [1, { type: "turn-completed" }] },
    { idle: true },
    { diffed: true },
    list(1),
    { write: { "refresh.txt": "one\ntwo\n" } },
    { call: ["worktree:refresh-diffs", [alpha, [1, "1", 1.5, 9]]] },
    { state: true },
    { call: ["worktree:refresh-diffs", [path.join(alpha, "nope"), [1]]] },
    { call: ["worktree:refresh-diffs", [alpha, "1"]] },
    { call: ["worktree:refresh-diffs", [alpha]] },
    { write: { "focus.txt": "f\n" } },
    { call: ["daemon:focus", [{ focused: true }]], quiet: true },
    { diffed: true },
    { write: { "opened.txt": "o\n" } },
    { call: ["chat:set-open", [chat(1)]], quiet: true },
    { pause: 1500 },
    { state: true },
    { pause: 5000 },
    { call: ["chat:set-open", [chat(1)]], quiet: true },
    { diffed: true },
    { call: ["chat:set-open", [null]], quiet: true },
    ...turn(3, "Name this chat after the release notes", "cm-4"),
    ...turn(4, "INVALID title wanted", "cm-5"),
    { titled: true },
    { state: true },
    list(1, "last"),
    { disk: true },
    { call: ["checkpoint:preview", [{ chatId: chat(1), id: "$last.0.id" }]], quiet: true },
  ];
}

const TIME = /^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function normalize(value, key) {
  if (Array.isArray(value)) return value.map((item) => normalize(item));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, normalize(item, name)]));
  if (typeof value === "number" && value > 1.7e12 && value < 4.2e12) return "<ms>";
  if (typeof value === "string" && TIME.test(value) && !value.startsWith("2099")) return "<time>";
  if (typeof value === "string" && UUID.test(value)) return "<uuid>";
  if (key === "turnId" && value != null) return "<turn>";
  if (["epoch", "version", "revision", "dev", "ino"].includes(key)) return "<n>";
  return value;
}

function tree(folder, skip) {
  const out = {};
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const relative = path.relative(folder, full);
      if (skip(relative)) continue;
      const stat = fs.lstatSync(full);
      if (stat.isDirectory()) walk(full);
      else out[relative] = { mode: (stat.mode & 0o777).toString(8), body: fs.readFileSync(full, "utf8") };
    }
  };
  walk(folder);
  return out;
}

function disk(layout) {
  const checkpoints = path.join(layout.dataDir, "checkpoints");
  const manifests = fs.existsSync(checkpoints)
    ? fs
        .readdirSync(checkpoints)
        .filter((name) => UUID.test(name))
        .map((name) => {
          const file = path.join(checkpoints, name, "manifest.json");
          const raw = fs.readFileSync(file, "utf8");
          return { raw: normalize(JSON.parse(raw)), mode: (fs.statSync(file).mode & 0o777).toString(8), keys: raw.match(/"[^"]+":/g).join("") };
        })
        .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))
    : null;
  const blobs = fs.existsSync(path.join(checkpoints, "blobs")) ? fs.readdirSync(path.join(checkpoints, "blobs")).sort() : null;
  const defaults = path.join(layout.dataDir, "turn-defaults.json");
  return {
    worktree: tree(layout.alpha, (relative) => relative === ".git" || (relative.startsWith(".milagre/") && relative !== ".milagre/checkpoint-ignore")),
    turnDefaults: fs.existsSync(defaults) ? fs.readFileSync(defaults, "utf8") : null,
    advisors: fs.existsSync(path.join(layout.dataDir, "advisors")),
    manifests,
    blobs,
  };
}

function resolve(value, saved) {
  if (typeof value === "string" && value.startsWith("$")) return value.slice(1).split(".").reduce((item, key) => item?.[key], saved);
  if (Array.isArray(value)) return value.map((item) => resolve(item, saved));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item, saved)]));
  return value;
}

const RECORDED = new Set(["project:state"]);
async function run(layout, client, emit) {
  const events = [];
  client.on("event", (event) => events.push(event));
  const cases = [];
  const saved = {};
  const runs = async () => Object.keys((await client.call("chat:runs", [])).runs ?? {}).length;
  const until = async (done, what) => {
    const deadline = Date.now() + 30000;
    while (!(await done())) {
      assert(Date.now() < deadline, what);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  for (const step of scenario(layout.alpha)) {
    if (step.emit) {
      await emit(`${layout.alpha}#${step.emit[0]}`, step.emit[1], step.emit[0] === 2 ? "codex" : "claude");
      continue;
    }
    if (step.idle) {
      await until(async () => !(await runs()), "a turn never ended");
      continue;
    }
    if (step.queueStarted) {
      const chatId = `${layout.alpha}#${step.queueStarted}`;
      await until(async () => {
        const { state } = await client.call("state:read", [layout.alpha]);
        const queued = state.sessions[step.queueStarted]?.queued ?? [];
        return queued.length === 0 && Boolean((await client.call("chat:runs", [])).runs?.[chatId]);
      }, "a queued message never started");
      continue;
    }
    if (step.pause) {
      await new Promise((resolve) => setTimeout(resolve, step.pause));
      continue;
    }
    if (step.titled) {
      await until(async () => !Object.values((await client.call("state:read", [layout.alpha])).state.sessions).some((s) => s.titlePending), "a title never settled");
      continue;
    }
    if (step.write) {
      for (const [name, body] of Object.entries(step.write)) {
        const file = path.join(layout.alpha, name);
        if (body === null) fs.rmSync(file);
        else {
          fs.mkdirSync(path.dirname(file), { recursive: true });
          fs.writeFileSync(file, body);
        }
      }
      continue;
    }
    if (step.diffed) {
      // diff-refresh.cjs reads a Worktree's line counts 1.2 s after a turn ends, and on a Project's first read.
      await until(async () => {
        const { state } = await client.call("state:read", [layout.alpha]);
        return isDeepStrictEqual(state.worktrees[1].diff, await readDiffStat(layout.alpha, state.worktrees[1].base));
      }, "a Worktree's diff never settled");
      continue;
    }
    if (step.state) {
      const { state } = await client.call("state:read", [layout.alpha]);
      cases.push({ state: normalize(state) });
      continue;
    }
    if (step.disk) {
      cases.push({ disk: disk(layout) });
      continue;
    }
    const [method, rawArgs] = step.call;
    const args = resolve(rawArgs, saved);
    const from = events.length;
    let outcome;
    try {
      const result = await client.call(method, args);
      if (step.save) saved[step.save] = result;
      outcome = { result: result ?? null };
    } catch (error) {
      outcome = { error: { code: error.code, message: error.message } };
    }
    // Which channels a command announced on, not how often; the read-only checkpoint commands announce nothing.
    const channels = [...new Set(events.slice(from).map((event) => event.channel))].filter((channel) => RECORDED.has(channel));
    const quiet = step.quiet || ["checkpoint:list", "checkpoint:preview", "checkpoint:rewind"].includes(method);
    cases.push({ method, args: normalize(args), ...normalize(outcome), ...(quiet ? {} : { channels }) });
  }
  return cases;
}

async function nodeRun(layout, out) {
  cleanEnvironment(layout);
  const { browserOwnerToken, OWNER_VARIABLE } = require(path.join(repo, "packages/core/src/browser-owner.cjs"));
  const { startDaemon } = require(path.join(repo, "apps/daemon/src/server.cjs"));
  const { connect } = require(path.join(repo, "apps/daemon/src/client.cjs"));
  const sessions = [];
  const turns = { claude: [], codex: [] };
  const createSession = (provider, options) => {
    const session = {
      provider,
      options,
      turnActive: false,
      closed: false,
      async startTurn(request) {
        session.turnActive = true;
        turns[provider].push({ prompt: request.prompt, model: request.model, compactWindow: request.compactWindow ?? null, replies: request.replies ?? null });
        const n = turns[provider].length;
        return provider === "claude" ? { turnId: `turn-c${n}`, steered: false, promptId: `prompt-c${n}` } : { turnId: `turn-x${n}`, steered: false };
      },
      async interrupt() {
        if (!session.turnActive) return;
        session.turnActive = false;
        options.emit({ type: "turn-cancelled" });
      },
      async setPermissionMode() {},
      async close() {
        session.closed = true;
      },
    };
    sessions.push(session);
    return session;
  };
  const model = (provider) => async ({ system, prompt }) => fakeTitle(provider, system, prompt);
  const daemon = await startDaemon({
    dataDir: layout.dataDir,
    version: "cp5a-differential",
    homeDir: layout.home,
    runtimeOptions: {
      cwd: "/",
      chatsHome: layout.chatsHome,
      worktreeRoot: layout.worktreeRoot,
      registryRoots: [],
      titleModels: { claude: model("claude"), codex: model("codex") },
      createSession,
      agentCli: async () => ({ command: layout.cli }),
    },
  });
  const client = await connect({ dataDir: layout.dataDir });
  try {
    const cases = await run(layout, client, async (chatId, event) => {
      const live = () => sessions.findLast((item) => !item.closed && item.turnActive && item.options.env?.[OWNER_VARIABLE] === browserOwnerToken(chatId));
      const deadline = Date.now() + 10000;
      while (!live()) {
        assert(Date.now() < deadline, `no running agent session for ${chatId}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const session = live();
      if (/^turn-(completed|failed|cancelled)$/.test(event.type)) session.turnActive = false;
      session.options.emit(event);
    });
    fs.writeFileSync(out, JSON.stringify({ cases, turns }, null, 2));
  } finally {
    client.close();
    await daemon.close();
  }
}

async function clientRun(layout, out) {
  cleanEnvironment(layout);
  const { connect } = require(path.join(repo, "apps/daemon/src/client.cjs"));
  const answers = readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]();
  const client = await connect({ dataDir: layout.dataDir });
  try {
    const cases = await run(layout, client, async (chatId, event, provider) => {
      process.stdout.write(`EMIT ${JSON.stringify({ chatId, event, provider })}\n`);
      const { value } = await answers.next();
      assert.equal(value, "OK");
    });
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
  for (const provider of Object.keys(a.turns))
    try {
      assert.deepStrictEqual(b.turns[provider], a.turns[provider]);
    } catch {
      differences.push({ turns: provider, node: a.turns[provider], rust: b.turns[provider] });
    }
  if (differences.length) {
    console.error(JSON.stringify(differences, null, 2));
    process.exitCode = 1;
  }
  const kind = (item) => (item.method ? (item.method.startsWith("checkpoint:") ? "checkpoint" : "call") : item.state ? "state" : "disk");
  const counts = {};
  for (const item of a.cases) counts[kind(item)] = (counts[kind(item)] ?? 0) + 1;
  console.log(JSON.stringify({ cases: a.cases.length, ...counts, turns: Object.values(a.turns).flat().length, differences: differences.length }));
}

async function rollback(layout, out) {
  const env = gitEnv(layout);
  const child = spawn(
    process.execPath,
    [path.join(repo, "apps/daemon/src/cli.cjs"), "serve", "--data-dir", layout.dataDir, "--app-version", "cp5a-rollback", "--cwd", "/", "--chats-home", layout.chatsHome, "--worktree-root", layout.worktreeRoot],
    { env, stdio: ["ignore", "pipe", "pipe"] },
  );
  const exited = once(child, "exit");
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr = (stderr + chunk).slice(-8192)));
  const lines = readline.createInterface({ input: child.stdout });
  const ready = await Promise.race([once(lines, "line").then(([line]) => JSON.parse(line)), exited.then(([code]) => Promise.reject(new Error(`Node exited ${code}: ${stderr}`)))]);
  assert.equal(ready.status, "ready");
  const { connect } = require(path.join(repo, "apps/daemon/src/client.cjs"));
  const client = await connect({ dataDir: layout.dataDir });
  const project = await client.call("project:read", [layout.alpha, { state: true }]);
  const list = await client.call("checkpoint:list", [{ chatId: `${layout.alpha}#1` }]);
  const preview = await client.call("checkpoint:preview", [{ chatId: `${layout.alpha}#1`, id: list[0].id }]);
  assert.deepEqual(await client.call("daemon:stop", []), { stopping: true });
  client.close();
  const [code] = await exited;
  assert.equal(code, 0, stderr);
  fs.writeFileSync(out, JSON.stringify({ state: normalize(project.state), list: normalize(list), preview: normalize(preview) }));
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
