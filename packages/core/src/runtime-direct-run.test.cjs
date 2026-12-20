const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createRuntime } = require("./runtime.cjs");
const { waitUntil } = require("./agents/test-helpers.cjs");

const providers = ["claude", "codex", "antigravity", "kiro", "grok", "pi"];
const models = Object.fromEntries(
  providers.map((provider) => [
    provider,
    [{ id: `${provider}-model`, name: provider, recommended: true, efforts: ["high"], defaultEffort: "high", fastMode: false, ultracode: false }],
  ]),
);

async function fixture(t) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-direct-")));
  const project = path.join(dir, "project");
  await fs.mkdir(project);
  execFileSync("git", ["init", "-qb", "main", project]);
  execFileSync("git", [
    "-C",
    project,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.test",
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--allow-empty",
    "-qm",
    "Initial",
  ]);
  const turns = [];
  const runtime = createRuntime({
    dataDir: path.join(dir, "data"),
    chatsHome: path.join(dir, "chats"),
    worktreeRoot: path.join(dir, "worktrees"),
    registryRoots: [],
    cwd: project,
    environmentReady: Promise.resolve(),
    titleModels: {},
    agentCli: async () => ({ command: "fixture" }),
    agentModels: async () => models,
    createSession(provider, options) {
      return {
        turnActive: false,
        startTurn: async (request) => {
          turns.push({ provider, request });
          options.emit({ type: "turn-started", turnId: "turn" });
          options.emit({ type: "turn-completed" });
          return { turnId: "turn" };
        },
        close: async () => {},
      };
    },
  });
  t.after(async () => {
    await runtime.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const opened = await runtime.openProject(project);
  const worktreeId = Object.values(opened.state.worktrees)[0].id;
  return { runtime, project, worktreeId, turns };
}

test("a redirected send cannot fall back to an ordinary writable Chat after its task disappears", async (t) => {
  const { runtime, project, worktreeId } = await fixture(t);
  const request = {
    projectPath: project,
    worktreeId,
    sessionId: null,
    body: "hello",
    prompt: "hello",
    provider: "codex",
    model: "codex-model",
    permissionMode: "ask",
  };
  const { sessionId } = await runtime.invoke("chat:send", [request]);
  assert.equal(await runtime.invoke("chat:task-target", [project, sessionId, "removed"]), false);
  const redirect = { ...request, sessionId, expectedTaskId: "removed", clientMessageId: "redirect" };
  await assert.rejects(runtime.invoke("chat:send", [redirect]), /current Chat for this task/);
  assert.equal(await runtime.invoke("chat:send-status", [project, redirect.clientMessageId]), null);
});

test("desktop and phone Chat sends execute on each explicitly named provider while the Orchestrator stays off", async (t) => {
  const { runtime, project, worktreeId, turns } = await fixture(t);
  for (const provider of providers) {
    const body = `run on ${provider} model=${provider}-model effort=high: Reply ready`;
    const { sessionId } = await runtime.invoke("chat:send", [
      {
        projectPath: project,
        worktreeId,
        sessionId: null,
        provider: "codex",
        model: "wrong-default",
        body,
        prompt: body,
        permissionMode: "ask",
        sentFrom: "phone",
      },
    ]);
    await waitUntil(() => turns.some((entry) => entry.provider === provider));
    assert.equal(turns.at(-1).request.model, `${provider}-model`);
    assert.equal(turns.at(-1).request.effort, "high");
    assert.equal(turns.at(-1).request.permissionMode, "ask");
    assert.match(turns.at(-1).request.prompt, /Reply ready/);
    const session = runtime.snapshot().projects.find((entry) => entry.path === project).state.sessions[sessionId];
    assert.equal(session.orchestrator, undefined);
  }
  assert.equal((await runtime.invoke("orchestrator:read")).tasks.length, 0);
});

test("the standalone owner command creates a visible ordinary Chat with a new Worktree and validates before mutation", async (t) => {
  const { runtime, project, turns } = await fixture(t);
  await assert.rejects(runtime.invoke("chat:run", [{ projectPath: project, provider: "codex", model: "missing", prompt: "Review" }]), /not available/);
  const before = Object.keys(runtime.snapshot().projects.find((entry) => entry.path === project).state.sessions).length;
  const result = await runtime.invoke("chat:run", [{ projectPath: project, provider: "antigravity", prompt: "Analyze the source", permissionMode: "ask" }]);
  await waitUntil(() => turns.length === 1);
  const state = runtime.snapshot().projects.find((entry) => entry.path === project).state;
  assert.equal(result.kind, "direct");
  assert.equal(result.provider, "antigravity");
  assert.equal(Object.keys(state.sessions).length, before + 1);
  assert.equal(state.sessions[result.sessionId].orchestrator, undefined);
  assert.notEqual(state.worktrees[state.sessions[result.sessionId].worktree_id].path, project);
  assert.equal((await runtime.invoke("orchestrator:read")).tasks.length, 0);
});
