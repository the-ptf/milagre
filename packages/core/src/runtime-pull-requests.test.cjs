const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createRuntime } = require("./runtime.cjs");
const { waitUntil, fakeTurnSession } = require("./agents/test-helpers.cjs");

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
    createSession: (_provider, options) => fakeTurnSession(options, turns),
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
  await assert.rejects(runtime.invoke("pull-requests:list", [{ state: "merged", updatedSince: 0 }]), /26 hours/);
  const updatedSince = Date.now() - 25 * 60 * 60_000;
  const answer = await runtime.invoke("pull-requests:list", [{ state: "merged", force: true, updatedSince }]);
  assert.equal(calls[0].updatedSince, updatedSince);
  assert.deepEqual(answer.chats, []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].state, "merged");
  assert.equal(calls[0].force, true);
  assert.deepEqual(calls[0].projects, [{ path: project, name: "project", origin: "github.com/acme/web" }]);
  assert.deepEqual(await runtime.invoke("pull-requests:checks", [{ repo: "acme/web", number: 3 }]), [{ repo: "acme/web", number: 3 }]);
});

test("scoped PR reads search only shared repositories and exclude private Projects and linked Chats", async (t) => {
  const { registerPullRequests } = require("./runtime/pull-requests.cjs");
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "milagre-scoped-list-"));
  const projects = [
    { path: "/shared", name: "Shared", origin: "github.com/example/project" },
    { path: "/other", name: "Other", origin: "github.com/example/project" },
    { path: "/private", name: "Private", origin: "github.com/example/private" },
  ];
  const commands = new Map([["project:recent", () => projects]]);
  commands.handle = commands.set;
  const states = {
    projects: () => projects.map((project) => project.path),
    loaded: (title) => ({ sessions: { 1: { id: 1, title, summary: { pullRequests: [pr.url] } } } }),
  };
  t.mock.timers.enable({ apis: ["setInterval"] });
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  const queries = [];
  const pullRequestListExec = async (_, args) => {
    if (args[0] === "auth") return { stdout: "token" };
    queries.push(args.join(" "));
    if (args.some((arg) => arg.startsWith("q="))) {
      started.resolve();
      await release.promise;
    }
    const data = args.some((arg) => arg.startsWith("q="))
      ? { search: { nodes: [{ ...pr, state: "MERGED", repository: { nameWithOwner: "example/project" } }] } }
      : { r0: { nameWithOwner: "example/project" } };
    return { stdout: JSON.stringify({ data }) };
  };
  let granted = true;
  const broadcasts = [];
  const changes = [];
  const fleetPullRequests = {
    active: (paths) => granted && paths.has("/shared"),
    changed: (paths, state) => changes.push([[...paths], state]),
  };
  const service = registerPullRequests({
    commands,
    states,
    emit: (channel) => broadcasts.push(channel),
    options: { dataDir, pullRequestListExec, fleetPullRequests, readPullRequest: async () => null },
  });
  t.after(async () => {
    service.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const pending = commands.get("pull-requests:list")({}, { projectPaths: ["/shared"], state: "merged", updatedSince: Date.now() });
  await started.promise;
  const other = commands.get("pull-requests:list")({}, { projectPaths: [], state: "merged" });
  release.resolve();
  const [result, empty] = await Promise.all([pending, other]);
  assert.deepEqual(result.repos, ["example/project"]);
  assert.deepEqual(
    result.items[0].projects.map((project) => project.path),
    ["/shared"],
  );
  assert.deepEqual(result.items[0].chats, [{ projectPath: "/shared", chatId: 1, title: "/shared" }]);
  assert.ok(queries.every((query) => !query.includes("private")));
  assert.deepEqual(empty.items, []);
  const searches = () => queries.filter((query) => query.includes(" q=repo:")).length;
  assert.equal(searches(), 1);
  t.mock.timers.tick(60_000);
  await waitUntil(() => searches() === 2);
  assert.ok(changes.some(([paths, state]) => paths.includes("/shared") && state === "merged"));
  assert.ok(!broadcasts.includes("pull-requests:list-changed"));
  granted = false;
  t.mock.timers.tick(60_000);
  await new Promise(setImmediate);
  assert.equal(searches(), 2);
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
