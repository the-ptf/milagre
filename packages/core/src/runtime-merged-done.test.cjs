const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { existsSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createRuntime } = require("./runtime.cjs");
const { waitUntil } = require("./agents/test-helpers.cjs");

const HOUR = 60 * 60 * 1000;
const git = (cwd, ...args) => execFileSync("git", ["-C", cwd, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], { encoding: "utf8" });

test("a Done Chat whose PR was squash-merged keeps its transcript while its Worktree and branch go; unmerged work keeps its Worktree", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "milagre-merged-done-")));
  const folder = path.join(dir, "app");
  const origin = path.join(dir, "origin.git");
  await fs.mkdir(folder);
  git(dir, "init", "-q", "--bare", "-b", "main", origin);
  git(folder, "init", "-qb", "main");
  git(folder, "commit", "--allow-empty", "-qm", "Initial");
  git(folder, "remote", "add", "origin", origin);
  git(folder, "push", "-q", "-u", "origin", "main");
  const prs = new Map();
  const openBranches = new Set();
  const ends = [];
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
    agentCli: async () => ({ command: "fixture" }),
    readPullRequestState: async (cwd) => ({ known: true, pr: { state: openBranches.has(cwd) ? "OPEN" : "MERGED" } }),
    pullRequestListExec: async (_command, args) => {
      const query = args.find((arg) => arg.startsWith("query=")) ?? "";
      const data = {};
      for (const [, key, number] of query.matchAll(/(p\d+):repository\(owner:"o",name:"r"\)\{pullRequest\(number:(\d+)\)/g))
        data[key] = { pullRequest: prs.get(Number(number)) ?? null };
      return { stdout: JSON.stringify({ data }) };
    },
    createSession(_provider, options) {
      return {
        turnActive: false,
        startTurn: async (request) => {
          const number = /PR (\d+)/.exec(request.prompt ?? request.body ?? "")?.[1] ?? "0";
          options.emit({ type: "turn-started", turnId: "turn" });
          const detail = `$ gh pr create --fill\nhttps://github.com/o/r/pull/${number}\n`;
          options.emit({ type: "step-started", step: { id: `pr-${number}`, kind: "shell", title: "Ran `gh pr create`", detail } });
          options.emit({ type: "step-completed", id: `pr-${number}`, status: "done", detail });
          options.emit({ type: "text-delta", messageId: `reply-${number}`, text: `Opened PR ${number}.` });
          options.emit({ type: "turn-completed" });
          ends.push(number);
          return { turnId: "turn" };
        },
        close: async () => {},
      };
    },
  });
  const realNow = Date.now;
  t.after(async () => {
    Date.now = realNow;
    await runtime.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  await runtime.openProject(folder);

  const chatOn = async (number) => {
    const made = await runtime.invoke("worktree:create", [{ projectPath: folder, baseBranch: "main", prompt: `work ${number}` }]);
    const session = Object.values(made.project.state.sessions).find((item) => item.worktree_id === made.worktreeId);
    const worktree = made.project.state.worktrees[made.worktreeId];
    await runtime.invoke("chat:send", [
      { projectPath: folder, sessionId: session.id, body: `Open PR ${number}`, provider: "claude", model: "m", permissionMode: "full" },
    ]);
    await waitUntil(() => ends.includes(String(number)));
    await fs.writeFile(path.join(worktree.path, `${number}.txt`), `${number}\n`);
    git(worktree.path, "add", ".");
    git(worktree.path, "commit", "-qm", `work ${number}`);
    git(worktree.path, "push", "-q", "-u", "origin", "HEAD");
    const branch = git(worktree.path, "rev-parse", "--abbrev-ref", "HEAD").trim();
    const head = git(worktree.path, "rev-parse", "HEAD").trim();
    return { id: session.id, path: worktree.path, branch, head, number };
  };
  const squashMerge = (chat) => {
    git(folder, "fetch", "-q", "origin");
    git(folder, "merge", "-q", "--squash", `origin/${chat.branch}`);
    git(folder, "commit", "-qm", `Squash PR ${chat.number}`);
    git(folder, "push", "-q", "origin", "main", `:${chat.branch}`);
    git(chat.path, "fetch", "-q", "--prune", "origin");
    prs.set(chat.number, {
      url: `https://github.com/o/r/pull/${chat.number}`,
      number: chat.number,
      state: "MERGED",
      headRefOid: chat.head,
      mergedAt: new Date(realNow()).toISOString(),
      repository: { nameWithOwner: "o/r" },
    });
  };

  const merged = await chatOn(1);
  const later = await chatOn(2);
  const open = await chatOn(3);
  squashMerge(merged);
  squashMerge(later);
  await fs.writeFile(path.join(later.path, "after.txt"), "after\n");
  git(later.path, "add", ".");
  git(later.path, "commit", "-qm", "after the merge");
  openBranches.add(open.path);
  prs.set(3, { url: "https://github.com/o/r/pull/3", number: 3, state: "OPEN", headRefOid: open.head, repository: { nameWithOwner: "o/r" } });

  const summaryOf = async (id) => (await runtime.invoke("project:current")).state.sessions[id];
  assert.deepEqual((await summaryOf(merged.id)).summary.pullRequests, ["https://github.com/o/r/pull/1"]);
  await runtime.invoke("done:settings:save", [{ retentionHours: 1 }]);
  for (const chat of [merged, later, open]) await runtime.invoke("chat:patch", [folder, chat.id, { done: true }]);
  Date.now = () => realNow() + HOUR + 60_000;
  assert.equal((await runtime.sweepDone()).length, 3);

  const state = (await runtime.invoke("project:current")).state;
  const kept = state.sessions[merged.id];
  assert.equal(existsSync(merged.path), false, "the merged Worktree is removed");
  assert.equal(git(folder, "branch", "--list", merged.branch).trim(), "", "and its branch");
  assert.equal(kept.archived, true, "its Chat stays as an archived reference");
  assert.equal(kept.formerWorktree.path, merged.path);
  assert.equal(state.worktrees[kept.worktree_id].path, folder, "in the Project folder");
  assert.deepEqual(kept.summary.pullRequests, ["https://github.com/o/r/pull/1"], "with its PR and transcript");
  assert.ok(kept.summary.count > 0);

  assert.equal(existsSync(later.path), true, "a commit after the merge keeps its Worktree");
  assert.equal(existsSync(open.path), true, "an open PR keeps its Worktree");
  assert.equal(state.sessions[later.id].archived, true);
  assert.equal(state.sessions[later.id].formerWorktree, undefined);
});
