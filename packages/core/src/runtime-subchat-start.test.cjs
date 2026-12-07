const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { createRuntime } = require("./runtime.cjs");
const { waitUntil } = require("./agents/test-helpers.cjs");

async function fixture(t) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-subchat-start-")));
  const project = path.join(dir, "project");
  await fs.mkdir(project);
  execFileSync("git", ["init", "-b", "main", project], { stdio: "ignore" });
  const turns = [];
  const runtime = createRuntime({
    dataDir: path.join(dir, "data"),
    chatsHome: path.join(dir, "chats"),
    cwd: project,
    environmentReady: Promise.resolve(),
    titleModels: {},
    agentCli: async () => ({ command: "fixture" }),
    agentModels: async () => ({
      claude: [{ id: "claude-test", name: "Claude Test", recommended: true, efforts: ["high"], defaultEffort: "high" }],
      codex: [{ id: "codex-test", name: "Codex Test", recommended: true, efforts: ["medium"], defaultEffort: "medium" }],
    }),
    createSession(provider, options) {
      return {
        turnActive: false,
        startTurn: async (request) => {
          turns.push({ provider, model: request.model ?? options.model, prompt: request.prompt });
          options.emit({ type: "turn-started", turnId: `turn-${turns.length}` });
          options.emit({ type: "turn-completed" });
          return { turnId: `turn-${turns.length}` };
        },
        interrupt: async () => options.emit({ type: "turn-cancelled" }),
        close: async () => {},
      };
    },
  });
  t.after(async () => {
    await runtime.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const opened = await runtime.openProject(project);
  const parent = Object.values(opened.state.sessions)[0];
  const parentKey = `${project}#${parent.id}`;
  await runtime.invoke("chat:send", [
    {
      projectPath: project,
      sessionId: parent.id,
      worktreeId: parent.worktree_id,
      body: "ship the pill",
      prompt: "ship the pill",
      images: [],
      files: [],
      provider: "codex",
      model: "codex-test",
      permissionMode: "full",
    },
  ]);
  await waitUntil(() => turns.length === 1);
  const state = async () => (await runtime.invoke("project:snapshot", [project])).state;
  return { runtime, project, parent, parentKey, turns, state };
}

test("a Subchat started from the Agents pill nests under its parent, in its Worktree, with the person's own first message", async (t) => {
  const f = await fixture(t);
  const { chatKey } = await f.runtime.invoke("subchat:create", [f.parentKey, { body: "QA the pill on iPad" }]);
  await waitUntil(() => f.turns.length === 2);
  const id = Number(chatKey.slice(chatKey.lastIndexOf("#") + 1));
  const state = await f.state();
  assert.equal(state.sessions[id].parent, f.parent.id);
  assert.equal(state.sessions[id].worktree_id, f.parent.worktree_id);
  assert.equal(state.sessions[id].permissionMode, "full");
  assert.deepEqual(
    state.messages.filter((message) => message.session_id === id && message.role === "user").map((message) => message.body),
    ["QA the pill on iPad"],
  );
  assert.equal(f.turns[1].provider, "codex");
  assert.equal(f.turns[1].model, "codex-test");
  assert.match(f.turns[1].prompt, /QA the pill on iPad/);
  assert.doesNotMatch(f.turns[1].prompt, /Delegation/);
});

test("a Subchat can run on another provider's recommended model, and refuses an empty task or a missing parent", async (t) => {
  const f = await fixture(t);
  await f.runtime.invoke("subchat:create", [f.parentKey, { body: "Review the stop path", provider: "claude" }]);
  await waitUntil(() => f.turns.length === 2);
  assert.equal(f.turns[1].provider, "claude");
  assert.equal(f.turns[1].model, "claude-test");
  await assert.rejects(f.runtime.invoke("subchat:create", [f.parentKey, { body: "   " }]));
  await assert.rejects(f.runtime.invoke("subchat:create", [`${f.project}#999`, { body: "Hello" }]), /Chat|belong/i);
});

test("a Link Chat's Subchat nests under it in its own workspace, with the person's own first message", async (t) => {
  const f = await fixture(t);
  const folders = [];
  for (const name of ["api", "web"]) {
    const folder = path.join(path.dirname(f.project), name);
    await fs.mkdir(folder);
    execFileSync("git", ["init", "-qb", "main", folder]);
    execFileSync("git", ["-C", folder, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-qm", "Initial"]);
    await f.runtime.openProject(folder);
    folders.push(folder);
  }
  const projects = (await f.runtime.invoke("project:registry")).filter((project) => folders.includes(project.path));
  const link = await f.runtime.invoke("link:create", [{ name: "Food", projectIds: projects.map((project) => project.id) }]);
  await f.runtime.invoke("link:open", [link.id]);
  const send = { body: "ship it", prompt: "ship it", images: [], files: [], provider: "codex", model: "codex-test", permissionMode: "full" };
  const sent = await f.runtime.invoke("link:send", [{ ...send, linkId: link.id, sessionId: null, operationId: randomUUID() }]);
  await waitUntil(() => f.turns.length === 2);
  const parentKey = `milagre-link:${link.id}#${sent.sessionId}`;
  const { chatKey } = await f.runtime.invoke("subchat:create", [parentKey, { body: "QA the API" }]);
  await waitUntil(() => f.turns.length === 3);
  const id = Number(chatKey.slice(chatKey.lastIndexOf("#") + 1));
  const state = (await f.runtime.invoke("link:snapshot", [link.id])).state;
  assert.equal(chatKey.startsWith(`milagre-link:${link.id}#`), true);
  assert.equal(state.sessions[id].parent, sent.sessionId);
  assert.notEqual(state.sessions[id].workspacePath, state.sessions[sent.sessionId].workspacePath);
  assert.deepEqual(
    state.messages.filter((message) => message.session_id === id && message.role === "user").map((message) => message.body),
    ["QA the API"],
  );
  assert.equal(f.turns[2].model, "codex-test");
});
