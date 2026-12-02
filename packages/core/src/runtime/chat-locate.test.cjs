const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createGit } = require("../git/client.cjs");
const { createChatLocator } = require("./chat-locate.cjs");

function repo(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-locate-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, "app");
  const worktree = path.join(root, "worktrees", "fix");
  const git = (...args) => execFileSync("git", args, { cwd: project, stdio: "ignore" });
  fs.mkdirSync(project);
  git("init", "-q", "-b", "main");
  git("-c", "user.email=a@b.c", "-c", "user.name=a", "commit", "-q", "--allow-empty", "-m", "init");
  git("worktree", "add", "-q", worktree, "-b", "fix");
  return { root, project, worktree };
}

const locator = (known, sessions = { 3: { id: 3 } }) =>
  createChatLocator({
    knownProjects: async () => known,
    loadedWorktreeProject: () => null,
    commonDir: (folder) => createGit().commonDir(folder),
    sessions: async () => sessions,
  });

test("a Chat is found from its Project folder or from any of its Worktrees", async (t) => {
  const { project, worktree } = repo(t);
  const locate = locator([project]);
  assert.deepEqual(await locate({ path: project, sessionId: 3 }), { projectPath: project, sessionId: 3 });
  assert.deepEqual(await locate({ path: `${worktree}/`, sessionId: 3 }), { projectPath: project, sessionId: 3 });
});

test("an unknown folder, an unknown Chat and a malformed request are told apart", async (t) => {
  const { root, project } = repo(t);
  const locate = locator([project]);
  assert.deepEqual(await locate({ path: path.join(root, "elsewhere"), sessionId: 3 }), { missing: "project" });
  assert.deepEqual(await locator([])({ path: project, sessionId: 3 }), { missing: "project" });
  assert.deepEqual(await locate({ path: project, sessionId: 99 }), { missing: "chat", projectPath: project });
  await assert.rejects(locate({ path: "relative", sessionId: 3 }), /Project path and a Chat number/);
  await assert.rejects(locate({ path: project, sessionId: 0 }), /Project path and a Chat number/);
});
