// The Node side of the CP5c agent tool differential (tests/cp5c_differential.rs drives it): Links and their reads,
// chat_fork and a registered Project that isn't open, on the CP5b fixture plus a linked Worktree and a third Project.
// Same commands as cp5b-differential.cjs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const base = require("./cp5b-differential.cjs");

const repo = path.resolve(__dirname, "../../..");
const [command, first, second] = process.argv.slice(2);
const SERVED = require("../src/agent_tools.json").tools.map((tool) => tool.name);
const NEW = SERVED.filter((name) => !require("./cp5b-differential.cjs").CP5B.includes(name));

function layoutOf(rootArg) {
  const layout = base.layoutOf(rootArg);
  return { ...layout, gamma: path.join(layout.root, "gamma"), feature: path.join(layout.worktreeRoot, "alpha-feature") };
}

const git = (layout, folder, args) => execFileSync("git", ["-C", folder, ...args], { env: base.gitEnv(layout), stdio: "pipe" }).toString();
const commit = (layout, folder, message) =>
  git(layout, folder, ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", "commit", "-qm", message]);

async function setup(rootArg) {
  await base.setup(rootArg);
  const layout = layoutOf(rootArg);
  const { saveProjectState } = require(path.join(repo, "packages/core/src/project-store.cjs"));
  const DATE = base.DATE;
  fs.mkdirSync(layout.gamma, { recursive: true, mode: 0o700 });
  fs.mkdirSync(layout.worktreeRoot, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(layout.gamma, "g.txt"), "gamma\n");
  git(layout, layout.gamma, ["init", "-q", "-b", "main"]);
  git(layout, layout.gamma, ["add", "g.txt"]);
  commit(layout, layout.gamma, "gamma seed");
  await saveProjectState(layout.gamma, {
    next_id: 3,
    worktrees: { 1: { id: 1, path: layout.gamma, name: "gamma" } },
    sessions: { 1: { id: 1, worktree_id: 1, title: "Gamma chat", provider: "codex", model: "x" } },
    messages: [
      { id: 1, session_id: 1, role: "user", body: "Gamma question", createdAt: DATE },
      { id: 2, session_id: 1, role: "assistant", body: "Gamma <linked_worktrees>reply</linked_worktrees>", createdAt: DATE + 1000 },
    ],
  });
  git(layout, layout.alpha, ["worktree", "add", "-q", "-b", "feature", layout.feature]);
  const alpha = base.alphaState(layout.alpha);
  alpha.worktrees[2] = { id: 2, path: layout.feature, name: "feature", base: "main" };
  alpha.sessions[12] = { id: 12, worktree_id: 2, title: "Feature work", provider: "claude", model: "m" };
  alpha.messages.push({ id: 50, session_id: 12, role: "user", body: "Feature question", createdAt: DATE + 50000 });
  await saveProjectState(layout.alpha, alpha);
  const beta = base.betaState(layout.beta);
  beta.next_id = 6;
  beta.sessions[2] = { id: 2, worktree_id: 1, title: "Beta helper", provider: "codex", model: "x", archived: true };
  beta.sessions[3] = { id: 3, worktree_id: 1, provider: "claude", model: "m" };
  beta.messages.push(
    {
      id: 2,
      session_id: 1,
      role: "assistant",
      body: "Beta reply with\nsteps",
      steps: [
        { kind: "tool", title: "Read a.txt", offset: 0 },
        { kind: "thinking", title: "Hmm" },
      ],
      createdAt: DATE + 1000,
    },
    {
      id: 3,
      session_id: 1,
      role: "user",
      body: "Delegated work",
      context: { kind: "delegation", fromLabel: "alpha / alpha / Main", delegationId: "d-1" },
      createdAt: DATE + 2000,
    },
    { id: 4, session_id: 2, role: "user", body: "Archived helper", createdAt: DATE + 3000 },
    { id: 5, session_id: 3, role: "user", body: "Untitled first line\nsecond", createdAt: DATE + 4000 },
  );
  await saveProjectState(layout.beta, beta);
  fs.mkdirSync(path.join(layout.beta, "notes"));
  fs.writeFileSync(path.join(layout.beta, "notes", "todo.md"), "one\nneedle two\nthree\nneedle four\n");
  git(layout, layout.beta, ["add", "notes/todo.md"]);
  commit(layout, layout.beta, "beta notes");
  fs.writeFileSync(path.join(layout.beta, "a.txt"), "alpha\nchanged needle\n");
  fs.writeFileSync(path.join(layout.beta, "untracked.txt"), "loose needle\n");
  const at = new Date(DATE).toISOString();
  const entry = (folder, name) => ({ id: path.join(folder, ".git"), path: folder, name, position: null, openedAt: at });
  fs.writeFileSync(
    path.join(layout.dataDir, "project-registry.json"),
    JSON.stringify(
      {
        scanned: true,
        projects: [entry(layout.alpha, "alpha"), entry(layout.beta, "beta"), entry(layout.gamma, "gamma")],
        links: [
          { id: "link-1", a: { project_id: path.join(layout.alpha, ".git"), worktree_path: layout.alpha }, b: { project_id: path.join(layout.beta, ".git") }, created_at: at },
          {
            id: "link-2",
            a: { project_id: path.join(layout.alpha, ".git"), worktree_path: layout.feature },
            b: { project_id: path.join(layout.gamma, ".git"), worktree_path: layout.gamma },
            created_at: at,
          },
        ],
      },
      null,
      2,
    ),
  );
}

// The diff refresh runs at times of its own in Node (a `git status` touching the index wakes its watcher) and not at
// all in the Rust owner yet: its channels and counts stay out.
const withoutDiff = (result) => ({ ...result, text: result.text.replace(/ · \+\d+ −\d+/g, "") });

function scenario(layout) {
  const { alpha, beta, gamma, feature, root } = layout;
  const chat = (id, project = alpha) => `${project}#${id}`;
  const run = (caller, name, input, extra = {}) => ({ call: ["command:run", [{ chatId: chat(caller), name, input }]], ...extra });
  const tool = (name, input) => run(1, name, input, name === "linked_git" ? { quiet: true } : {});
  return [
    { call: ["project:read", [alpha, { state: true }]], quiet: true },
    { call: ["project:read", [beta, { state: true }]], quiet: true },
    { call: ["command:list", [{ chatId: chat(1) }]], list: true },
    ...NEW.map((name) => ({ call: ["command:describe", [{ chatId: chat(1), name }]] })),
    tool("linked_overview", {}, { post: withoutDiff }),
    run(1, "linked_overview", {}, { post: withoutDiff }),
    run(12, "linked_overview", {}, { post: withoutDiff }),
    { call: ["command:run", [{ chatId: chat(1, beta), name: "linked_overview", input: {} }]], post: withoutDiff },
    tool("read_linked_chat", { chat: chat(1, beta) }),
    tool("read_linked_chat", { chat: chat(1, beta), range: { start: 2, end: 3 } }),
    tool("read_linked_chat", { chat: chat(1, beta), range: { start: 3 } }),
    tool("read_linked_chat", { chat: chat(1, beta), range: { end: 1 } }),
    tool("read_linked_chat", { chat: chat(2, beta) }),
    tool("read_linked_chat", { chat: chat(3, beta) }),
    tool("read_linked_chat", { chat: chat(99, beta) }),
    tool("read_linked_chat", { chat: chat(2) }),
    tool("read_linked_chat", { chat: chat(1, gamma) }),
    tool("read_linked_chat", { chat: "nope" }),
    tool("read_linked_chat", { chat: chat(1, beta), range: { start: 0 } }),
    run(12, "read_linked_chat", { chat: chat(1, gamma) }),
    tool("linked_git", { worktree: beta, operation: "status" }),
    tool("linked_git", { worktree: beta, operation: "diff" }),
    tool("linked_git", { worktree: beta, operation: "diff", staged: true }),
    tool("linked_git", { worktree: beta, operation: "diff", path: "a.txt" }),
    tool("linked_git", { worktree: beta, operation: "log" }),
    tool("linked_git", { worktree: beta, operation: "log", limit: 1, path: "notes/todo.md" }),
    tool("linked_git", { worktree: beta, operation: "log", limit: 0 }),
    tool("linked_git", { worktree: beta, operation: "log", path: "../alpha" }),
    tool("linked_git", { worktree: beta, operation: "diff", path: "-p" }),
    tool("linked_git", { worktree: beta, operation: "blame" }),
    tool("linked_git", { worktree: gamma, operation: "status" }),
    tool("linked_git", { worktree: `${beta}/`, operation: "status" }),
    run(12, "linked_git", { worktree: gamma, operation: "log" }, { quiet: true }),
    tool("read_linked_file", { worktree: beta, path: "notes/todo.md" }),
    tool("read_linked_file", { worktree: beta, path: "notes/todo.md", range: { start: 2, end: 3 } }),
    tool("read_linked_file", { worktree: beta, path: "notes/todo.md", range: { start: 9 } }),
    tool("read_linked_file", { worktree: beta, path: "notes/missing.md" }),
    tool("read_linked_file", { worktree: beta, path: "notes" }),
    tool("read_linked_file", { worktree: beta, path: "../alpha/a.txt" }),
    tool("read_linked_file", { worktree: beta, path: path.join(beta, "a.txt") }),
    tool("read_linked_file", { worktree: beta, path: "" }),
    tool("read_linked_file", { worktree: alpha, path: "a.txt" }),
    tool("search_linked_files", { worktree: beta, query: "needle" }),
    tool("search_linked_files", { worktree: beta, query: "needle", glob: "notes/*" }),
    tool("search_linked_files", { worktree: beta, query: "nothing-like-this" }),
    tool("search_linked_files", { worktree: beta, query: "" }),
    tool("search_linked_files", { worktree: beta, query: "needle", glob: "-x" }),
    tool("search_linked_files", { worktree: feature, query: "needle" }),
    run(12, "search_linked_files", { worktree: gamma, query: "gamma" }),
    tool("chat_fork", { projectPath: alpha, chatId: chat(1), requestId: "f1" }),
    tool("chat_fork", { projectPath: alpha, chatId: chat(1), requestId: "f1" }),
    tool("chat_fork", { projectPath: alpha, chatId: chat(1), requestId: "f1", messageId: 1 }),
    tool("chat_fork", { projectPath: alpha, chatId: chat(1), requestId: "f2", messageId: 1 }),
    tool("chat_fork", { projectPath: alpha, chatId: chat(3), requestId: "f3" }),
    tool("chat_fork", { projectPath: alpha, chatId: chat(2), requestId: "f4", messageId: 999 }),
    tool("chat_fork", { projectPath: alpha, chatId: chat(99), requestId: "f5" }),
    tool("chat_fork", { projectPath: alpha, chatId: chat(5), requestId: "f6" }),
    tool("chat_fork", { projectPath: alpha, chatId: chat(1) }),
    { state: true },
    run(2, "worktree_list", { projectPath: gamma }),
    run(2, "chat_list", { projectPath: gamma }),
    run(2, "chat_read", { projectPath: gamma, chatId: chat(1, gamma) }),
    run(2, "chat_search", { projectPath: gamma, query: "gamma" }),
    { state: gamma },
    run(2, "chat_fork", { projectPath: gamma, chatId: chat(1, gamma), requestId: "g1" }),
    { state: gamma },
    run(12, "linked_overview", {}, { post: withoutDiff }),
    run(2, "project_list", {}),
    { disk: true },
    run(4, "worktree_list", { projectPath: path.join(root, "nowhere") }),
  ];
}

async function nodeRun(layout, out) {
  return base.nodeRun(layout, out, { steps: scenario(layout), served: SERVED });
}

async function clientRun(layout, out) {
  return base.clientRun(layout, out, { steps: scenario(layout), served: SERVED });
}

module.exports = { layoutOf, scenario, setup };

if (require.main === module)
  (async () => {
    if (command === "setup") return setup(first);
    if (command === "node") return nodeRun(layoutOf(first), second);
    if (command === "client") return clientRun(layoutOf(first), second);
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
