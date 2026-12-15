// Deterministic saved state for the memory benchmark: the same bytes on every run, generated from a seed.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const FIXTURES = {
  "new-chat": { worktrees: 1, chats: 1, turns: () => 1, steps: 4 },
  "large-chat": { worktrees: 1, chats: 1, turns: () => 400, steps: 40 },
  "large-project": { worktrees: 100, chats: 1200, turns: (index) => (index % 40 === 0 ? 60 : 2 + (index % 7)), steps: 12 },
};
const EPOCH = Date.UTC(2026, 10, 1);

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS =
  "the host keeps a chat window open while the agent reads files runs tests and edits code so the renderer shows each step with its output and a summary of what changed in the worktree before the next turn starts".split(
    " ",
  );

function text(next, words) {
  let out = "";
  for (let index = 0; index < words; index++) out += (index ? " " : "") + WORDS[Math.floor(next() * WORDS.length)];
  return out;
}

function reply(next, turn) {
  const parts = [`## Step ${turn}`, text(next, 60), "", `- ${text(next, 12)}`, `- ${text(next, 10)}`, `- \`${text(next, 2)}\` ${text(next, 8)}`, ""];
  if (next() < 0.6) {
    const lines = Array.from({ length: 8 + Math.floor(next() * 30) }, (_, line) => `  const value${line} = compute("${text(next, 3)}", ${line});`);
    parts.push("```ts", "export function example() {", ...lines, "}", "```", "");
  }
  if (next() < 0.3) parts.push("| File | Change |", "| --- | --- |", ...Array.from({ length: 5 }, (_, row) => `| src/file-${row}.ts | ${text(next, 4)} |`), "");
  parts.push(text(next, 40));
  return parts.join("\n");
}

function steps(next, at, count) {
  const list = [];
  let clock = at;
  for (let index = 0; index < count; index++) {
    const kind = ["thinking", "shell", "shell", "read", "edit"][Math.floor(next() * 5)];
    const id = `step-${at}-${index}`;
    const base = { id, kind, startedAt: clock, status: "done", offset: index * 40, durationMs: 120, endedAt: clock + 120 };
    clock += 400;
    if (kind === "thinking") list.push({ ...base, title: "Thought for 1s", detail: text(next, 50) });
    else if (kind === "shell")
      list.push({
        ...base,
        title: `Ran \`npm test -- --only ${text(next, 1)}\``,
        input: `npm test -- --only ${text(next, 3)}`,
        hasDetail: false,
        detail: text(next, 80),
      });
    else if (kind === "read") list.push({ ...base, title: `Read \`src/${text(next, 1)}.ts\``, file: `/repo/src/${text(next, 1)}.ts` });
    else list.push({ ...base, title: `Edited \`src/${text(next, 1)}.ts\``, file: `/repo/src/${text(next, 1)}.ts`, summary: "+12 -3" });
  }
  return list;
}

/** Git confined to `cwd`: no inherited GIT_* settings, user or system config, or discovery of a repository above it. */
function git(cwd, ...args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));
  Object.assign(env, { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CEILING_DIRECTORIES: path.dirname(cwd) });
  execFileSync("git", args, { cwd, env, stdio: "ignore" });
}

/** Writes `<work>/repo` (a Git repository whose `.milagre` holds the fixture) and its Worktrees; returns the repository path. */
function writeFixture(name, work) {
  const spec = FIXTURES[name];
  if (!spec) throw new Error(`Unknown fixture ${name}`);
  const next = random(0x5eed + name.length);
  const repo = path.join(work, "repo");
  const data = path.join(repo, ".milagre");
  fs.mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(repo, ".gitignore"), ".milagre\n");
  fs.writeFileSync(path.join(repo, "README.md"), "# perf\n");
  git(repo, "add", ".");
  git(repo, "-c", "user.name=perf", "-c", "user.email=perf@example.com", "commit", "-q", "-m", "init");
  fs.mkdirSync(data);
  let id = 1;
  const worktrees = {};
  const sessions = {};
  const rows = [];
  for (let index = 0; index < spec.worktrees; index++) {
    const worktreeId = ++id;
    const branch = index === 0 ? "main" : `perf/worktree-${index}`;
    const worktreePath = index === 0 ? repo : path.join(work, "worktrees", String(index));
    if (index) git(repo, "worktree", "add", "-q", "-b", branch, worktreePath);
    worktrees[worktreeId] = { id: worktreeId, project_id: 1, path: worktreePath, name: branch, ...(index ? { base: "main", generatedBranch: branch } : {}) };
  }
  const worktreeIds = Object.keys(worktrees).map(Number);
  const { summarizeChat } = require("../../packages/shared/src/chat-summary.mjs");
  for (let index = 0; index < spec.chats; index++) {
    const chatId = ++id;
    const at = EPOCH + index * 60000;
    const messages = [];
    for (let turn = 0; turn < spec.turns(index); turn++) {
      messages.push({
        id: ++id,
        session_id: chatId,
        role: "user",
        body: turn ? text(next, 20) : `Chat ${index}: ${text(next, 14)}`,
        images: [],
        context: null,
      });
      messages.push({
        id: ++id,
        session_id: chatId,
        role: "assistant",
        body: reply(next, turn),
        model: "claude-perf",
        outcome: "completed",
        steps: steps(next, at + turn * 1000, Math.floor(next() * spec.steps)),
      });
    }
    const summary = { ...summarizeChat(messages), lastAt: at, firstAt: at };
    sessions[chatId] = {
      id: chatId,
      worktree_id: worktreeIds[index % worktreeIds.length],
      agent_name: index ? `perf/chat-${index}` : "main",
      status: "Created",
      provider: "claude",
      title: `Perf Chat ${index}`,
      summary,
    };
    rows.push(...messages);
  }
  const state = {
    next_id: id + 1,
    projects: { 1: { id: 1, name: "perf" } },
    worktrees,
    sessions,
    connections: {},
    events: [],
    messages: { storedIn: "chats.db", format: 2 },
    approvals: [],
    tasks: {},
    artifacts: {},
    outputs: [],
    conflicts: [],
  };
  fs.writeFileSync(path.join(data, "coordination.json"), JSON.stringify(state));
  const { DatabaseSync } = require("node:sqlite");
  const db = new DatabaseSync(path.join(data, "chats.db"));
  db.exec(`CREATE TABLE messages (id NOT NULL UNIQUE, session_id INTEGER, position INTEGER NOT NULL, client_message_id TEXT, operation_id TEXT, payload TEXT NOT NULL);
    CREATE INDEX messages_session ON messages (session_id, position);
    CREATE INDEX messages_position ON messages (position);`);
  const insert = db.prepare("INSERT INTO messages (id, session_id, position, payload) VALUES (?, ?, ?, ?)");
  db.exec("BEGIN");
  rows.forEach((message, position) => insert.run(message.id, message.session_id, position, JSON.stringify(message)));
  db.exec("COMMIT");
  db.close();
  return { repo, chats: spec.chats, messages: rows.length, bytes: fs.statSync(path.join(data, "chats.db")).size };
}

module.exports = { FIXTURES, writeFixture };
