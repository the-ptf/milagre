const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createRuntime } = require("./runtime.cjs");
const { waitUntil } = require("./agents/test-helpers.cjs");

const pr = { number: 12, title: "Faster PR panel", url: "https://github.com/example/project/pull/12", state: "OPEN", readyToMerge: false, hasConflicts: false };

test("pull-requests:snapshot answers for the Worktrees whose Chats have messages", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-pr-snapshot-")));
  const project = path.join(dir, "project");
  await fs.mkdir(project);
  execFileSync("git", ["init", "-b", "main", project], { stdio: "ignore" });
  const reads = [];
  const turns = [];
  const runtime = createRuntime({
    dataDir: path.join(dir, "data"),
    chatsHome: path.join(dir, "chats"),
    cwd: project,
    environmentReady: Promise.resolve(),
    titleModels: {},
    agentCli: async () => ({ command: "fixture" }),
    readPullRequest: async (folder) => {
      reads.push(folder);
      return pr;
    },
    readPullRequests: async (_folder, refs) => refs.map(() => null),
    createSession(_provider, options) {
      return {
        turnActive: false,
        startTurn: async (request) => {
          turns.push(request);
          options.emit({ type: "turn-started", turnId: "turn" });
          return { turnId: "turn" };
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
  const sessionId = Object.values(opened.state.sessions)[0].id;

  assert.deepEqual(
    await runtime.invoke("pull-requests:snapshot", [project]),
    { worktrees: {}, chats: {}, pending: false },
    "a Chat without messages has no PR row",
  );
  assert.deepEqual(await runtime.invoke("pull-requests:snapshot", [path.join(dir, "elsewhere")]), { worktrees: {}, chats: {}, pending: false });

  await runtime.invoke("chat:send", [
    {
      projectPath: project,
      sessionId,
      body: "Open a PR",
      prompt: "Open a PR",
      images: [],
      files: [],
      provider: "codex",
      model: "test",
      permissionMode: "full",
    },
  ]);
  await waitUntil(() => turns.length === 1);
  const snapshot = await runtime.invoke("pull-requests:snapshot", [project]);
  assert.deepEqual(snapshot, { worktrees: { [project]: pr }, chats: {}, pending: false });
  assert.deepEqual(reads, [project]);
});

test("pull-requests:open lists the repository's open PRs, once a minute at most", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-pr-open-")));
  const project = path.join(dir, "project");
  await fs.mkdir(project);
  execFileSync("git", ["init", "-b", "main", project], { stdio: "ignore" });
  const lists = [];
  const runtime = createRuntime({
    dataDir: path.join(dir, "data"),
    chatsHome: path.join(dir, "chats"),
    cwd: project,
    environmentReady: Promise.resolve(),
    titleModels: {},
    agentCli: async () => ({ command: "fixture" }),
    listOpenPullRequests: async (folder) => {
      lists.push(folder);
      return [{ ...pr, updatedAt: "2026-11-08T10:00:00Z" }];
    },
  });
  t.after(async () => {
    await runtime.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  await runtime.openProject(project);
  assert.deepEqual(await runtime.invoke("pull-requests:open", [project]), [{ ...pr, updatedAt: "2026-11-08T10:00:00Z" }]);
  await runtime.invoke("pull-requests:open", [project]);
  assert.deepEqual(lists, [project]);
  assert.deepEqual(await runtime.invoke("pull-requests:open", [path.join(dir, "elsewhere")]), []);
  assert.deepEqual(lists, [project]);
});

test("pull-requests:open rejects when gh fails so callers keep their last rows", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-pr-open-fail-")));
  const project = path.join(dir, "project");
  await fs.mkdir(project);
  execFileSync("git", ["init", "-b", "main", project], { stdio: "ignore" });
  let calls = 0;
  const runtime = createRuntime({
    dataDir: path.join(dir, "data"),
    chatsHome: path.join(dir, "chats"),
    cwd: project,
    environmentReady: Promise.resolve(),
    titleModels: {},
    agentCli: async () => ({ command: "fixture" }),
    listOpenPullRequests: async () => {
      calls += 1;
      if (calls === 1) throw new Error("gh timed out");
      return [{ ...pr, updatedAt: "2026-11-08T10:00:00Z" }];
    },
  });
  t.after(async () => {
    await runtime.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  await runtime.openProject(project);
  await assert.rejects(runtime.invoke("pull-requests:open", [project]), /gh timed out/);
  assert.deepEqual(await runtime.invoke("pull-requests:open", [project]), [{ ...pr, updatedAt: "2026-11-08T10:00:00Z" }]);
  assert.equal(calls, 2);
});

test("pull-requests:list reads every recent Project's repository with its origin", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-pr-list-")));
  const project = path.join(dir, "project");
  await fs.mkdir(project);
  execFileSync("git", ["init", "-b", "main", project], { stdio: "ignore" });
  const calls = [];
  const runtime = createRuntime({
    dataDir: path.join(dir, "data"),
    chatsHome: path.join(dir, "chats"),
    cwd: project,
    environmentReady: Promise.resolve(),
    titleModels: {},
    agentCli: async () => ({ command: "fixture" }),
    pullRequestList: {
      list: async (request) => {
        calls.push(request);
        return { viewer: "dana", fetchedAt: 1, repos: [], items: [], errors: [], chats: request.chatsFor("https://github.com/acme/web/pull/1") };
      },
      checksOf: async (request) => [request],
    },
  });
  t.after(async () => {
    await runtime.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  await runtime.openProject(project);
  assert.equal((await runtime.invoke("project:recent"))[0].origin, undefined);
  execFileSync("git", ["-C", project, "remote", "add", "origin", "git@github.com:Acme/Web.git"], { stdio: "ignore" });
  const answer = await runtime.invoke("pull-requests:list", [{ state: "merged", force: true }]);
  assert.deepEqual(answer.chats, []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].state, "merged");
  assert.equal(calls[0].force, true);
  assert.deepEqual(calls[0].projects, [{ path: project, name: "project", origin: "github.com/acme/web" }]);
  assert.deepEqual(await runtime.invoke("pull-requests:checks", [{ repo: "acme/web", number: 3 }]), [{ repo: "acme/web", number: 3 }]);
});

test("the review agent's reports go through the runtime: off until switched on, then read back and triaged", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-pr-reviews-")));
  const project = path.join(dir, "project");
  await fs.mkdir(project);
  execFileSync("git", ["init", "-b", "main", project], { stdio: "ignore" });
  const runtime = createRuntime({
    dataDir: path.join(dir, "data"),
    chatsHome: path.join(dir, "chats"),
    cwd: project,
    environmentReady: Promise.resolve(),
    titleModels: {},
    agentCli: async () => ({ command: "fixture" }),
  });
  t.after(async () => {
    await runtime.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const url = "https://github.com/acme/web/pull/7";
  const report = { url, summary: "One bug", findings: [{ path: "a.ts", line: 2, severity: "medium", title: "Off by one" }] };
  await assert.rejects(runtime.invoke("pr-reviews:report", [report, "/p#1"]), /review agent is off/);
  assert.deepEqual(await runtime.invoke("pr-reviews:settings:save", [{ enabled: true }]), { enabled: true });
  const answer = await runtime.invoke("pr-reviews:report", [report, "/p#1"]);
  assert.equal(answer.medium, 1);
  assert.equal(answer.babysat, false, "No Babysit Heartbeat watches this PR");
  const review = await runtime.invoke("pr-reviews:read", [url]);
  assert.equal(review.findings[0].title, "Off by one");
  const triaged = await runtime.invoke("pr-reviews:set-status", [{ url, ids: [review.findings[0].id], status: "dismissed" }]);
  assert.equal(triaged.findings[0].status, "dismissed");
  assert.deepEqual(await runtime.invoke("pr-reviews:counts", []), { [url]: { open: 0, high: 0, medium: 0, low: 0, reviewedAt: review.reviewedAt } });
});
