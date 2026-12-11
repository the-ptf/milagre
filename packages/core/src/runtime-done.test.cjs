const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { existsSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createRuntime } = require("./runtime.cjs");
const { runTool } = require("./linked-tools.cjs");
const { waitUntil } = require("./agents/test-helpers.cjs");

const HOUR = 60 * 60 * 1000;

test("the Done sweep archives Chats past their retention, removes a clean worktree, keeps unsaved work and leaves a reopened Chat", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-done-")));
  const folder = path.join(dir, "app");
  await fs.mkdir(folder);
  execFileSync("git", ["init", "-qb", "main", folder]);
  execFileSync("git", ["-C", folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-qm", "Initial"]);
  const runtime = createRuntime({
    cwd: folder,
    titleModels: {},
    expandSkills: false,
    dataDir: path.join(dir, "profile"),
    chatsHome: path.join(dir, "chats"),
    worktreeRoot: path.join(dir, "worktrees"),
    registryRoots: [],
    environmentReady: Promise.resolve(),
    emit: () => {},
  });
  const realNow = Date.now;
  t.after(async () => {
    Date.now = realNow;
    await runtime.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  await runtime.openProject(folder);
  const chatOn = async (prompt) => {
    const made = await runtime.invoke("worktree:create", [{ projectPath: folder, baseBranch: "main", prompt }]);
    const session = Object.values(made.project.state.sessions).find((item) => item.worktree_id === made.worktreeId);
    return { id: session.id, path: made.project.state.worktrees[made.worktreeId].path };
  };
  const clean = await chatOn("clean work");
  const dirty = await chatOn("dirty work");
  const reopened = await chatOn("reopened work");
  await fs.writeFile(path.join(dirty.path, "notes.txt"), "unsaved");
  await runtime.invoke("done:settings:save", [{ retentionHours: 1 }]);
  for (const chat of [clean, dirty, reopened]) await runtime.invoke("chat:patch", [folder, chat.id, { done: true }]);
  await runtime.invoke("chat:patch", [folder, reopened.id, { done: false }]);

  assert.deepEqual(await runtime.sweepDone(), [], "nothing is due before its retention");
  Date.now = () => realNow() + HOUR + 60_000;
  const archived = await runtime.sweepDone();
  assert.deepEqual(archived.sort(), [`${folder}#${clean.id}`, `${folder}#${dirty.id}`].sort());

  const state = (await runtime.invoke("project:current")).state;
  assert.equal(existsSync(clean.path), false, "a clean worktree goes with its Chat");
  const home = Object.values(state.worktrees).find((worktree) => worktree.path === folder);
  assert.equal(state.sessions[clean.id].archived, true, "its Chat stays, archived, as a reference");
  assert.equal(state.sessions[clean.id].worktree_id, home.id, "in the Project folder");
  assert.equal(state.sessions[clean.id].formerWorktree.path, clean.path);
  assert.equal(existsSync(path.join(dirty.path, "notes.txt")), true, "unsaved work is kept");
  assert.equal(state.sessions[dirty.id].archived, true);
  assert.equal(state.sessions[reopened.id].archived, undefined, "a reopened Chat stays");
  assert.equal(existsSync(reopened.path), true);
});

test("moving a main Chat to Done takes every open subchat with it and reopening brings them back; a Chat without subchats moves alone", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-done-family-")));
  const project = path.join(dir, "project");
  await fs.mkdir(project);
  execFileSync("git", ["init", "-qb", "main", project]);
  execFileSync("git", ["-C", project, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-qm", "Initial"]);
  const sessions = [];
  const runtime = createRuntime({
    cwd: project,
    dataDir: path.join(dir, "profile"),
    chatsHome: path.join(dir, "chats"),
    worktreeRoot: path.join(dir, "worktrees"),
    environmentReady: Promise.resolve(),
    emit: () => {},
    titleModels: {},
    agentCli: async () => ({ command: "/fake" }),
    createSession(_provider, options) {
      const session = {
        options,
        startTurn: async () => {
          options.emit({ type: "turn-started", turnId: "t" });
          options.emit({ type: "turn-completed" });
          return { turnId: "t" };
        },
        interrupt: async () => {},
        close: async () => {},
      };
      sessions.push(session);
      return session;
    },
  });
  t.after(async () => {
    await runtime.close();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  });
  const opened = await runtime.openProject(project);
  const main = Object.values(opened.state.sessions)[0].id;
  await runtime.invoke("chat:send", [{ projectPath: project, sessionId: main, body: "Work", provider: "claude", model: "claude-opus-5-5" }]);
  await waitUntil(() => sessions.length === 1);
  const subchat = async (parent, body) => {
    const expected = sessions.length + 1;
    const { chatKey } = await runtime.invoke("subchat:create", [`${project}#${parent}`, { body }]);
    await waitUntil(() => sessions.length === expected);
    return Number(chatKey.slice(chatKey.lastIndexOf("#") + 1));
  };
  const first = await subchat(main, "Check the tests");
  const second = await subchat(main, "Check the docs");
  const nested = await subchat(first, "Check one test");
  const earlier = await subchat(main, "Already finished");
  const read = async () => (await runtime.invoke("project:snapshot", [project])).state.sessions;
  let state = await read();
  assert.deepEqual(
    [first, second, nested, earlier].map((id) => state[id].parent),
    [main, main, first, main],
  );
  await runtime.invoke("chat:patch", [project, earlier, { done: true }]);
  const earlierAt = (await read())[earlier].done_at;
  await runtime.invoke("chat:patch", [project, second, { snoozed_until: Date.now() + HOUR }]);
  const made = await runtime.invoke("worktree:create", [{ projectPath: project, baseBranch: "main", prompt: "alone" }]);
  const alone = Object.values(made.project.state.sessions).find((item) => item.worktree_id === made.worktreeId).id;

  const heartbeat = sessions[1].options.linked.tools.find((tool) => tool.name === "heartbeat_create");
  await runTool(heartbeat, { name: "Check tests", prompt: "Check CI", every: "5m" });
  const listHeartbeats = async () => (await runtime.invoke("routines:list")).routines;
  assert.equal((await listHeartbeats())[0].target.chatId, `${project}#${first}`);
  const store = path.join(dir, "profile", "routines.json");
  await fs.rename(store, `${store}.saved`);
  await fs.mkdir(store);
  await assert.rejects(runtime.invoke("chat:patch", [project, main, { done: true }]));
  state = await read();
  for (const id of [main, first, second, nested]) assert.equal(state[id].done_at, undefined, "a failed Heartbeat write leaves Done retryable");
  await fs.rmdir(store);
  await fs.rename(`${store}.saved`, store);
  await runtime.invoke("chat:patch", [project, main, { done: true, unread: false }]);
  assert.deepEqual(await listHeartbeats(), []);
  state = await read();
  const mainAt = state[main].done_at;
  assert.ok(mainAt, "the main Chat is Done");
  for (const id of [first, second, nested]) assert.equal(state[id].done_at, mainAt, `subchat ${id} is Done with its main Chat`);
  assert.equal(state[second].snoozed_until, undefined, "a snoozed subchat leaves Snoozed for Done");
  assert.equal(state[earlier].done_at, earlierAt, "a subchat already Done keeps its own time");

  assert.equal(state[alone].done_at, undefined, "a Chat outside the family stays open");
  await runtime.invoke("chat:patch", [project, alone, { done: true }]);
  state = await read();
  assert.ok(state[alone].done_at, "a Chat without subchats moves to Done");
  assert.deepEqual(
    Object.values(state)
      .filter((session) => session.done_at === state[alone].done_at)
      .map(({ id }) => id),
    [alone],
    "and moves alone",
  );

  await runtime.invoke("chat:patch", [project, first, { done: true, unread: false }]);
  assert.equal((await read())[first].done_at, mainAt, "Done again on a Subchat already Done keeps its time, as closing folded tabs sends");

  await runtime.invoke("chat:patch", [project, main, { done: false }]);
  state = await read();
  assert.equal(state[main].done_at, undefined);
  for (const id of [first, second, nested]) assert.equal(state[id].done_at, undefined, `subchat ${id} reopens with its main Chat`);
  assert.equal(state[earlier].done_at, earlierAt, "a subchat Done on its own stays Done");
  assert.ok(state[alone].done_at, "a Chat outside the family stays Done");
});
