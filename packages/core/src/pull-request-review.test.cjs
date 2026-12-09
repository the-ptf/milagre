const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createPullRequestReview, GH_LOGIN, GH_MISSING } = require("./pull-request-review.cjs");

const noGit = { read: { run: async () => ({ ok: false, stdout: "" }) } };

async function until(condition) {
  for (let i = 0; i < 200 && !condition(); i++) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(condition());
}

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);

function prNode(overrides = {}) {
  return {
    id: "PR_1",
    number: 7,
    url: "https://github.com/acme/app/pull/7",
    title: "fix: thing",
    body: "Body",
    state: "OPEN",
    isDraft: false,
    createdAt: "2026-10-25T10:00:00Z",
    updatedAt: "2026-10-25T11:00:00Z",
    author: { login: "victor" },
    baseRefName: "main",
    headRefName: "milagre/x",
    headRefOid: HEAD,
    baseRefOid: BASE,
    additions: 10,
    deletions: 2,
    changedFiles: 2,
    mergeStateStatus: "CLEAN",
    reviewDecision: "APPROVED",
    viewerCanMergeAsAdmin: false,
    viewerDidAuthor: true,
    autoMergeRequest: null,
    labels: { nodes: [{ name: "mobile", color: "1d76db" }] },
    commits: { nodes: [{ commit: { oid: HEAD, messageHeadline: "fix: thing" } }] },
    checks: {
      nodes: [
        {
          commit: {
            statusCheckRollup: {
              contexts: {
                nodes: [
                  {
                    kind: "CheckRun",
                    name: "unit",
                    status: "COMPLETED",
                    conclusion: "SUCCESS",
                    checkSuite: { workflowRun: { workflow: { name: "CI" } } },
                  },
                  { kind: "CheckRun", name: "smoke", status: "COMPLETED", conclusion: "SKIPPED" },
                  { kind: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: "https://ci/lint" },
                  { kind: "StatusContext", context: "deploy", state: "PENDING" },
                ],
              },
            },
          },
        },
      ],
    },
    files: {
      nodes: [
        { path: "src/a.ts", additions: 8, deletions: 2, changeType: "MODIFIED" },
        { path: "src/b.ts", additions: 2, deletions: 0, changeType: "ADDED" },
      ],
      pageInfo: { hasNextPage: false, endCursor: null },
    },
    reviewRequests: { nodes: [{ requestedReviewer: { login: "jefo3" } }, { requestedReviewer: { combinedSlug: "acme/web" } }] },
    latestReviews: {
      nodes: [
        { author: { login: "marcos" }, state: "APPROVED", commit: { oid: HEAD } },
        { author: { login: "old" }, state: "CHANGES_REQUESTED", commit: { oid: BASE } },
      ],
    },
    reviewThreads: {
      nodes: [
        {
          id: "T_1",
          path: "src/a.ts",
          line: 31,
          originalLine: 30,
          diffSide: "RIGHT",
          isResolved: false,
          isOutdated: false,
          comments: {
            nodes: [{ id: "C_1", body: "Wait for the picker?", createdAt: "x", author: { login: "jefo3" }, pullRequestReview: { state: "COMMENTED" } }],
          },
        },
      ],
    },
    comments: { nodes: [] },
    pending: { nodes: [{ id: "R_9", comments: { totalCount: 2 } }] },
    ...overrides,
  };
}

/** A fake gh: answers queries by name, records every call. */
function fakeGh(answer) {
  const calls = [];
  const exec = async (command, args, options) => {
    if (args[0] === "auth" && !options?.cwd) return { stdout: "token\n" };
    calls.push(args);
    const query = args.find((arg) => arg.startsWith("query="))?.slice(6) ?? "";
    const result = await answer(args, query);
    if (result instanceof Error) throw result;
    return { stdout: typeof result === "string" ? result : JSON.stringify(result ?? {}) };
  };
  return { exec, calls };
}

test("detail shows the newest run of a check, not the older run a rerun cancelled", async () => {
  const run = (conclusion, startedAt, { workflow = "w1", status = "COMPLETED", name = "policy", app = "github-actions", created } = {}) => ({
    kind: "CheckRun",
    name,
    status,
    conclusion,
    startedAt,
    checkSuite: { createdAt: created, app: { slug: app }, workflowRun: workflow ? { workflow: { id: workflow, name: "PR policy" } } : null },
  });
  const contexts = (nodes) => ({ checks: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes } } } }] } });
  const outcomes = async (nodes) => {
    const { exec } = fakeGh(() => ({ data: { repository: { pullRequest: prNode(contexts(nodes)) } } }));
    const checks = (await createPullRequestReview({ exec }).detail({ cwd: "/w", number: 7 })).pr.checks;
    return checks.map((check) => check.outcome).toSorted();
  };
  assert.deepEqual(await outcomes([run("SUCCESS", "2026-12-02T22:51:16Z"), run("CANCELLED", "2026-12-02T22:51:02Z")]), ["pass"]);
  assert.deepEqual(await outcomes([run("CANCELLED", "2026-12-02T22:51:02Z"), run("FAILURE", "2026-12-02T22:51:16Z")]), ["fail"]);
  assert.deepEqual(
    await outcomes([run("SUCCESS", "2026-12-02T22:51:16Z"), run("CANCELLED", "2026-12-02T22:51:20Z", { workflow: "w2" })]),
    ["fail", "pass"],
    "the same name in another workflow is another check, even when the workflows share a display name",
  );
  assert.deepEqual(
    await outcomes([
      run("SUCCESS", "2026-12-02T22:51:16Z", { workflow: null, app: "circleci" }),
      run("FAILURE", "2026-12-02T22:51:20Z", { workflow: null, app: "vercel" }),
    ]),
    ["fail", "pass"],
    "checks of two apps outside Actions stay apart",
  );
  assert.deepEqual(
    await outcomes([run("CANCELLED", "2026-12-02T22:51:02Z"), run(null, null, { status: "QUEUED", created: "2026-12-02T22:51:16Z" })]),
    ["running"],
    "a queued rerun has no start time and still replaces its cancelled predecessor",
  );
  assert.deepEqual(await outcomes([run(null, null, { status: "QUEUED", created: "2026-12-02T22:51:16Z" }), run("CANCELLED", "2026-12-02T22:51:02Z")]), [
    "running",
  ]);
});

test("detail turns GitHub's PR into the panel's shape", async () => {
  const { exec } = fakeGh(() => ({ data: { repository: { pullRequest: prNode() } } }));
  const result = await createPullRequestReview({ exec }).detail({ cwd: "/w", number: 7 });
  assert.equal(result.ok, true);
  const pr = result.pr;
  assert.equal(pr.title, "fix: thing");
  // Failing first, then running, passing, skipped.
  assert.deepEqual(
    pr.checks.map((check) => [check.name, check.outcome]),
    [
      ["lint", "fail"],
      ["deploy", "running"],
      ["unit", "pass"],
      ["smoke", "skipped"],
    ],
  );
  assert.equal(pr.checks[2].workflow, "CI");
  assert.deepEqual(pr.reviewers, [
    { login: "marcos", state: "APPROVED" },
    { login: "old", state: "CHANGES_REQUESTED", stale: true },
    { login: "jefo3", state: "REQUESTED" },
    { login: "acme/web", state: "REQUESTED", team: true },
  ]);
  assert.deepEqual(
    pr.files.map((file) => [file.path, file.status]),
    [
      ["src/a.ts", "modified"],
      ["src/b.ts", "added"],
    ],
  );
  assert.deepEqual(pr.threads[0], {
    id: "T_1",
    path: "src/a.ts",
    line: 31,
    side: "RIGHT",
    resolved: false,
    outdated: false,
    comments: [{ id: "C_1", author: "jefo3", body: "Wait for the picker?", createdAt: "x" }],
  });
  assert.deepEqual(pr.pendingReview, { id: "R_9", count: 2 });
});

test("detail reads a PR once while a read is running, and a write starts the next read afresh", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const { exec, calls } = fakeGh(async (args) => {
    if (args[0] === "pr") return "";
    await gate;
    return { data: { repository: { pullRequest: prNode() } } };
  });
  const review = createPullRequestReview({ exec, git: noGit });
  const reads = () => calls.filter((args) => args[0] === "api").length / 3;
  const hover = review.detail({ cwd: "/w", number: 7 });
  const click = review.detail({ cwd: "/w", number: 7 });
  const other = review.detail({ cwd: "/w", number: 8 });
  await until(() => reads() === 2);
  await review.ready({ cwd: "/w", number: 7 });
  const afterWrite = review.detail({ cwd: "/w", number: 7 });
  await until(() => reads() === 3);
  release();
  const [first, second] = await Promise.all([hover, click, other, afterWrite]);
  assert.equal(first.pr, second.pr, "both share one read");
  assert.equal(first.ok, true);
});

test("a PR read before answers at once from the last read, in any folder of its repository, and reads GitHub behind it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-details-"));
  const file = path.join(dir, "pull-request-details.json");
  let title = "first";
  const { exec, calls } = fakeGh(() => ({ data: { repository: { pullRequest: prNode({ title }) } } }));
  const git = { read: { run: async (cwd, args) => (args[0] === "rev-parse" ? { ok: true, stdout: "/repo/.git\n" } : { ok: true, stdout: "0" }) } };
  const review = createPullRequestReview({ exec, git, file });
  assert.equal((await review.detail({ cwd: "/repo", number: 7 })).held, undefined);
  title = "second";
  const held = await review.detail({ cwd: "/repo/worktree", number: 7 });
  assert.equal(held.held, true);
  assert.equal(held.pr.title, "first");
  const fresh = await review.detail({ cwd: "/repo/worktree", number: 7, fresh: true });
  assert.equal(fresh.pr.title, "second");
  assert.equal(calls.length, 6, "the fresh read joins the one the held answer started");
  await review.ready({ cwd: "/repo", number: 7 });
  assert.equal((await review.detail({ cwd: "/repo", number: 7 })).held, undefined, "a write drops the held copy");
  assert.equal((await review.detail({ cwd: "/repo/worktree", number: 7 })).held, true);
  await review.resolve({ cwd: "/repo/worktree", threadId: "T_1" });
  assert.equal((await review.detail({ cwd: "/repo", number: 7 })).held, undefined, "a write naming no PR drops the repository's copies");
  review.close();
  const restarted = createPullRequestReview({ exec, git, file });
  assert.equal((await restarted.detail({ cwd: "/repo", number: 7 })).held, true, "the held copies survive a restart");
  restarted.close();
  const otherAccount = (command, args, options) => (args[0] === "auth" && !options?.cwd ? { stdout: "another\n" } : exec(command, args, options));
  const switched = createPullRequestReview({ exec: otherAccount, git, file });
  assert.equal((await switched.detail({ cwd: "/repo", number: 7 })).held, undefined, "another GitHub sign-in never sees them");
  switched.close();
  const signedOut = (command, args, options) =>
    args[0] === "auth" && !options?.cwd ? Promise.reject(new Error("not logged in")) : exec(command, args, options);
  const out = createPullRequestReview({ exec: signedOut, git, file });
  await out.detail({ cwd: "/repo", number: 7 });
  assert.equal((await out.detail({ cwd: "/repo", number: 7 })).held, undefined, "signed out, nothing is held");
  out.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("detail reads again when the PR moved between its parts, and counts local commits for each folder", async () => {
  let reads = 0;
  const { exec } = fakeGh((_args, query) => {
    reads++;
    const moved = reads === 2 ? { headRefOid: "c".repeat(40) } : {};
    return { data: { repository: { pullRequest: prNode({ files: { nodes: [{ path: query.includes("mergeStateStatus") ? "b.ts" : "a.ts" }] }, ...moved }) } } };
  });
  const git = {
    read: {
      run: async (cwd, args) => (args[0] === "rev-parse" ? { ok: true, stdout: "/repo/.git\n" } : { ok: true, stdout: cwd === "/repo/ahead" ? "2" : "0" }),
    },
  };
  const review = createPullRequestReview({ exec, git });
  const first = await review.detail({ cwd: "/repo", number: 7 });
  assert.equal(reads, 6, "the read that saw two heads is thrown away");
  assert.equal(first.pr.headRefOid, HEAD);
  assert.equal(first.pr.localCommits, undefined);
  assert.equal((await review.detail({ cwd: "/repo/ahead", number: 7 })).pr.localCommits, 2);
  assert.equal((await review.detail({ cwd: "/repo", number: 7 })).pr.localCommits, undefined, "one folder's count never reaches another");
  review.close();
});

test("warm reads ahead the newest open PRs the viewer wrote or reviews, skipping ones already read at that update", async () => {
  const { exec, calls } = fakeGh((args) => {
    const number = Number(args.find((arg) => arg.startsWith("number="))?.slice(7));
    return { data: { repository: { pullRequest: prNode({ number, updatedAt: `u${number}` }) } } };
  });
  const review = createPullRequestReview({ exec, git: noGit });
  const item = (number, extra) => ({ number, state: "OPEN", updatedAt: `u${number}`, authored: true, projects: [{ cwd: "/w" }], ...extra });
  const items = [
    item(1),
    item(2, { authored: false }),
    item(3, { authored: false, reviewRequested: true }),
    item(4, { state: "MERGED" }),
    item(5, { projects: [] }),
    ...Array.from({ length: 25 }, (_, index) => item(100 + index)),
  ];
  await review.warm(items);
  const read = () => [...new Set(calls.map((args) => Number(args.find((arg) => arg.startsWith("number="))?.slice(7))))];
  assert.equal(read().length, 20);
  assert.ok(!read().includes(2) && !read().includes(4) && !read().includes(5));
  const before = calls.length;
  await review.warm(items);
  assert.equal(calls.length, before, "nothing new to read");
  assert.equal((await review.detail({ cwd: "/w", number: 124 })).held, true);
});

test("detail counts the folder's commits an open PR doesn't have yet", async () => {
  const { exec } = fakeGh(() => ({ data: { repository: { pullRequest: prNode() } } }));
  const runs = [];
  const git = { read: { run: async (cwd, args) => (args[0] === "rev-list" && runs.push(args), { ok: true, stdout: "2\n" }) } };
  const result = await createPullRequestReview({ exec, git }).detail({ cwd: "/w", number: 7 });
  assert.equal(result.pr.localCommits, 2);
  assert.deepEqual(runs, [["rev-list", "--count", `${HEAD}..HEAD`]]);
  const merged = fakeGh(() => ({ data: { repository: { pullRequest: prNode({ state: "MERGED" }) } } }));
  const none = await createPullRequestReview({ exec: merged.exec, git }).detail({ cwd: "/w", number: 7 });
  assert.equal(none.pr.localCommits, undefined, "A merged PR has nothing left to push to");
});

test("detail pages through more than 100 files", async () => {
  const { exec, calls } = fakeGh((_args, query) =>
    query.includes("after:$after")
      ? {
          data: {
            repository: {
              pullRequest: {
                headRefOid: HEAD,
                baseRefOid: BASE,
                files: { nodes: [{ path: "c.ts", additions: 1, deletions: 0, changeType: "ADDED" }], pageInfo: { hasNextPage: false } },
              },
            },
          },
        }
      : {
          data: {
            repository: {
              pullRequest: prNode({ files: { nodes: [{ path: "a.ts", additions: 1, deletions: 0 }], pageInfo: { hasNextPage: true, endCursor: "CUR" } } }),
            },
          },
        },
  );
  const result = await createPullRequestReview({ exec }).detail({ cwd: "/w", number: 7 });
  assert.deepEqual(
    result.pr.files.map((file) => file.path),
    ["a.ts", "c.ts"],
  );
  assert.ok(calls.some((call) => call.includes("after=CUR")));
});

test("detail pages through more than 100 review threads and 100 checks", async () => {
  const thread = (id) => ({ id, path: "a.ts", line: 1, diffSide: "RIGHT", isResolved: false, isOutdated: false, comments: { nodes: [] } });
  const run = (name) => ({ kind: "CheckRun", name, status: "COMPLETED", conclusion: "FAILURE" });
  const rollup = (nodes, pageInfo) => [{ commit: { statusCheckRollup: { contexts: { nodes, pageInfo } } } }];
  const { exec, calls } = fakeGh((_args, query) => {
    if (query.includes("after:$after") && query.includes("reviewThreads")) {
      return { data: { repository: { pullRequest: { reviewThreads: { nodes: [thread("T_2")], pageInfo: { hasNextPage: false } } } } } };
    }
    if (query.includes("after:$after") && query.includes("contexts")) {
      return { data: { repository: { pullRequest: { headRefOid: HEAD, checks: { nodes: rollup([run("late")], { hasNextPage: false }) } } } } };
    }
    return {
      data: {
        repository: {
          pullRequest: prNode({
            reviewThreads: { nodes: [thread("T_1")], pageInfo: { hasNextPage: true, endCursor: "TCUR" } },
            checks: { nodes: rollup([run("early")], { hasNextPage: true, endCursor: "CCUR" }) },
          }),
        },
      },
    };
  });
  const result = await createPullRequestReview({ exec }).detail({ cwd: "/w", number: 7 });
  assert.deepEqual(
    result.pr.threads.map((item) => item.id),
    ["T_1", "T_2"],
  );
  assert.deepEqual(result.pr.checks.map((item) => item.name).toSorted(), ["early", "late"]);
  assert.ok(calls.some((call) => call.includes("after=TCUR")));
  assert.ok(calls.some((call) => call.includes("after=CCUR")));
});

test("gh failures come back as the user's next step", async () => {
  const signedOut = Object.assign(new Error("exit 4"), { code: 4, stderr: "To get started with GitHub CLI, please run:  gh auth login" });
  assert.deepEqual(await createPullRequestReview({ exec: fakeGh(() => signedOut).exec }).detail({ cwd: "/w", number: 7 }), { ok: false, message: GH_LOGIN });
  const missing = Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" });
  assert.deepEqual(await createPullRequestReview({ exec: fakeGh(() => missing).exec }).detail({ cwd: "/w", number: 7 }), { ok: false, message: GH_MISSING });
  const graphql = { errors: [{ message: "Could not resolve to a PullRequest with the number of 9." }] };
  assert.deepEqual(await createPullRequestReview({ exec: fakeGh(() => graphql).exec }).detail({ cwd: "/w", number: 9 }), {
    ok: false,
    message: "Could not resolve to a PullRequest with the number of 9.",
  });
  assert.equal((await createPullRequestReview({ exec: fakeGh(() => ({})).exec }).detail({ cwd: "/w", number: -1 })).ok, false);
});

test("GitHub's 5xx: reads ask again, writes don't, and GitHub's error page reads as a timeout", async () => {
  const noWait = { sleep: async () => {} };
  const badGateway = Object.assign(new Error("exit 1"), { code: 1, stderr: "gh: HTTP 502\n", stdout: "<!DOCTYPE html><title>Unicorn!</title>" });
  let failures = 1;
  const flaky = fakeGh(() => (failures-- > 0 ? badGateway : { data: { repository: { pullRequest: prNode() } } }));
  assert.equal((await createPullRequestReview({ exec: flaky.exec, retry: noWait, git: noGit }).detail({ cwd: "/w", number: 7 })).ok, true);
  assert.equal(flaky.calls.length, 4, "the one failed query of the three is asked again");

  const page = `non-200 OK status code: 504 Gateway Timeout body: "<!DOCTYPE html>\\r\\n<html>\\r\\n <head>\\r\\n <title>Unicorn! &middot; GitHub</title>"`;
  const timedOut = Object.assign(new Error("exit 1"), { code: 1, stderr: page });
  const down = fakeGh(() => timedOut);
  const review = createPullRequestReview({ exec: down.exec, retry: noWait });
  assert.deepEqual(await review.detail({ cwd: "/w", number: 7 }), { ok: false, message: "GitHub didn't answer in time (HTTP 504). Try again in a moment." });
  await until(() => down.calls.length === 9);
  assert.deepEqual(await review.ready({ cwd: "/w", number: 7 }), { ok: false, message: "GitHub didn't answer in time (HTTP 504). Try again in a moment." });
  assert.equal(down.calls.length, 10);

  const slowQuery = {
    errors: [{ message: "Something went wrong while executing your query. This may be the result of a timeout, or it could be a GitHub bug." }],
  };
  const slow = Object.assign(new Error("exit 1"), { code: 1, stderr: `gh: ${slowQuery.errors[0].message}`, stdout: JSON.stringify(slowQuery) });
  assert.deepEqual(await createPullRequestReview({ exec: fakeGh(() => slow).exec, retry: noWait }).detail({ cwd: "/w", number: 7 }), {
    ok: false,
    message: "GitHub didn't answer in time. Try again in a moment.",
  });
});

test("a line comment joins the pending review, creating it when there is none", async () => {
  const { exec, calls } = fakeGh((_args, query) => {
    if (query.includes("pending: reviews")) return { data: { repository: { pullRequest: { id: "PR_1", headRefOid: HEAD, pending: { nodes: [] } } } } };
    if (query.includes("addPullRequestReview(")) return { data: { addPullRequestReview: { pullRequestReview: { id: "R_new" } } } };
    return { data: { addPullRequestReviewThread: { thread: { id: "T_2" } } } };
  });
  const result = await createPullRequestReview({ exec }).comment({ cwd: "/w", number: 7, path: "src/a.ts", line: 12, body: "  Why here?  " });
  assert.deepEqual(result, { ok: true });
  const thread = calls.at(-1);
  assert.ok(thread.includes("review=R_new"));
  assert.ok(thread.includes("path=src/a.ts"));
  assert.ok(thread.includes("body=Why here?"));
  assert.ok(thread.includes("line=12"));
  assert.ok(calls[1].includes(`commit=${HEAD}`));
});

test("comments are checked before anything reaches GitHub", async () => {
  const { exec, calls } = fakeGh(() => ({ data: { repository: { pullRequest: { id: "PR_1", headRefOid: HEAD, pending: { nodes: [{ id: "R_1" }] } } } } }));
  const review = createPullRequestReview({ exec });
  assert.deepEqual(await review.comment({ cwd: "/w", number: 7, path: "../etc/passwd", line: 1, body: "x" }), {
    ok: false,
    message: "That file isn't in this PR.",
  });
  assert.deepEqual(await review.comment({ cwd: "/w", number: 7, path: "a.ts", line: 1, body: "   " }), { ok: false, message: "Write something first." });
  assert.deepEqual(await review.reply({ cwd: "/w", number: 7, threadId: "bad id!", body: "x" }), { ok: false, message: "That review item no longer exists." });
  // Only the pending-review lookups ran; no mutation did.
  assert.ok(calls.every((args) => !args.some((arg) => arg.includes("mutation"))));
});

test("submit sends the pending review, or a bare review when nothing is pending", async () => {
  let pending = [{ id: "R_1" }];
  const { exec, calls } = fakeGh((_args, query) =>
    query.includes("pending: reviews")
      ? { data: { repository: { pullRequest: { id: "PR_1", headRefOid: HEAD, pending: { nodes: pending } } } } }
      : { data: {} },
  );
  const review = createPullRequestReview({ exec });
  assert.deepEqual(await review.submit({ cwd: "/w", number: 7, event: "APPROVE", body: "" }), { ok: true });
  assert.ok(calls.at(-1).some((arg) => arg.includes("submitPullRequestReview")));
  assert.ok(calls.at(-1).includes("review=R_1"));
  pending = [];
  assert.deepEqual(await review.submit({ cwd: "/w", number: 7, event: "COMMENT", body: "" }), {
    ok: false,
    message: "Write a comment or add one to a line first.",
  });
  assert.deepEqual(await review.submit({ cwd: "/w", number: 7, event: "APPROVE", body: "", head: HEAD }), { ok: true });
  assert.ok(calls.at(-1).some((arg) => arg.includes("addPullRequestReview(")));
  assert.ok(calls.at(-1).includes(`commit=${HEAD}`), "the review is of the commit the viewer saw");
  const callsBefore = calls.length;
  assert.deepEqual(await review.submit({ cwd: "/w", number: 7, event: "APPROVE", body: "", head: BASE }), {
    ok: false,
    message: "This PR has new commits since you opened it. Look them over, then try again.",
  });
  assert.equal(calls.length, callsBefore + 1, "nothing is sent once the PR moved past what the viewer saw");
  pending = [{ id: "R_2", commit: { oid: BASE } }];
  assert.deepEqual(await review.submit({ cwd: "/w", number: 7, event: "APPROVE", body: "", head: HEAD }), {
    ok: false,
    message: "Your pending comments are on an older commit than the one on screen. Submit or discard them on GitHub, then try again.",
  });
  assert.ok(!calls.at(-1).some((arg) => arg.includes("submitPullRequestReview")), "a pending review on another commit is never sent");
  pending = [{ id: "R_3", commit: { oid: HEAD } }];
  assert.deepEqual(await review.submit({ cwd: "/w", number: 7, event: "APPROVE", body: "", head: HEAD }), { ok: true });
  assert.ok(calls.at(-1).includes("review=R_3"));
  assert.deepEqual(await review.submit({ cwd: "/w", number: 7, event: "MERGE", body: "" }), {
    ok: false,
    message: "Choose Comment, Approve or Request changes.",
  });
});

test("merge and ready run gh pr with only known flags", async () => {
  const { exec, calls } = fakeGh(() => "");
  const review = createPullRequestReview({ exec });
  await review.merge({ cwd: "/w", number: 7, method: "squash" });
  await review.merge({ cwd: "/w", number: 7, method: "rebase", auto: true, admin: true });
  await review.merge({ cwd: "/w", number: 7, disableAuto: true });
  await review.merge({ cwd: "/w", number: 7, method: "merge", head: HEAD });
  await review.ready({ cwd: "/w", number: 7, draft: true });
  assert.deepEqual(calls, [
    ["pr", "merge", "7", "--squash"],
    ["pr", "merge", "7", "--rebase", "--auto"],
    ["pr", "merge", "7", "--disable-auto"],
    ["pr", "merge", "7", "--merge", "--match-head-commit", HEAD],
    ["pr", "ready", "7", "--undo"],
  ]);
  assert.deepEqual(await review.merge({ cwd: "/w", number: 7, method: "--admin" }), { ok: false, message: "Choose squash, merge or rebase." });
});

test("labels and reviewers read the repo and edit the PR through gh pr edit", async () => {
  const { exec, calls } = fakeGh((args) =>
    args[0] === "label" ? [{ name: "bug", color: "d73a4a", description: "Broken" }, { name: "" }] : args[0] === "api" ? "octo\nhubot\n" : "",
  );
  const review = createPullRequestReview({ exec });
  assert.deepEqual(await review.labels({ cwd: "/w" }), { ok: true, labels: [{ name: "bug", color: "d73a4a", description: "Broken" }] });
  assert.deepEqual(await review.reviewerCandidates({ cwd: "/w" }), { ok: true, logins: ["octo", "hubot"] });
  await review.setLabels({ cwd: "/w", number: 7, add: ["good first issue", 'size: "S", fast'], remove: ["bug"] });
  await review.requestReviewers({ cwd: "/w", number: 7, add: ["octo", "acme/web"], remove: ["hubot"] });
  assert.deepEqual(await review.setLabels({ cwd: "/w", number: 7, add: [], remove: [] }), { ok: true }, "Nothing to change runs nothing");
  assert.deepEqual(calls.slice(2), [
    ["pr", "edit", "7", '--add-label="good first issue"', '--add-label="size: ""S"", fast"', '--remove-label="bug"'],
    ["pr", "edit", "7", "--add-reviewer=octo", "--add-reviewer=acme/web", "--remove-reviewer=hubot"],
  ]);
  assert.deepEqual(await review.requestReviewers({ cwd: "/w", number: 7, add: ["--admin x"] }), { ok: false, message: "That isn't a GitHub user." });
  assert.deepEqual(await review.setLabels({ cwd: "/w", number: 7, add: "bug" }), { ok: false, message: "That isn't a label." });
});

test("a PR attachment is read with gh's token, which goes to github.com only", async () => {
  const url = "https://github.com/user-attachments/assets/1a75943a-4133-4d9d-8fa3-99d4a0b689da";
  const signed = "https://github-production-user-asset.s3.amazonaws.com/1/shot.png?X-Amz-Signature=x";
  const { exec, calls } = fakeGh(() => "gho_token\n");
  const requests = [];
  const fetch = async (to, init = {}) => {
    requests.push([to, init.headers?.Authorization ?? null]);
    if (to === url) return new Response(null, { status: 302, headers: { location: signed } });
    return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/png" } });
  };
  const review = createPullRequestReview({ exec, fetch });
  assert.deepEqual(await review.image({ cwd: "/w", url }), { ok: true, dataUrl: "data:image/png;base64,AQID" });
  assert.deepEqual(calls, [["auth", "token", "--hostname", "github.com"]]);
  assert.deepEqual(requests, [
    [url, "token gho_token"],
    [signed, null],
  ]);
  for (const other of ["https://evil.example/user-attachments/assets/1a75943a-4133-4d9d-8fa3-99d4a0b689da", "http://127.0.0.1:8080/x.png", `${url}/../x`]) {
    assert.deepEqual(await review.image({ cwd: "/w", url: other }), { ok: false, message: "That isn't a GitHub image." });
  }
  assert.equal(requests.length, 2, "No other address is fetched");
  const html = createPullRequestReview({
    exec,
    fetch: async (to) =>
      to === url ? new Response(null, { status: 302, headers: { location: signed } }) : new Response("<html>", { headers: { "content-type": "text/html" } }),
  });
  assert.deepEqual(await html.image({ cwd: "/w", url }), { ok: false, message: "GitHub didn't send this image." });
});

test("repository screenshots use GitHub's raw contents API and never forward credentials to storage", async () => {
  const url = "https://github.com/acme/app/blob/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/.pr-assets/11965/asset1.png?raw=true";
  const api = "https://api.github.com/repos/acme/app/contents/.pr-assets/11965/asset1.png?ref=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  for (const redirect of [false, true]) {
    const requests = [];
    const review = createPullRequestReview({
      exec: fakeGh(() => "gho_token\n").exec,
      fetch: async (to, init = {}) => {
        assert.ok(init.signal instanceof AbortSignal);
        const { signal: _signal, ...options } = init;
        requests.push([to, options]);
        if (redirect && to === api) return new Response(null, { status: 302, headers: { location: "https://storage.example/signed.png" } });
        return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "application/vnd.github.raw+json; charset=utf-8" } });
      },
    });
    assert.deepEqual(await review.image({ cwd: "/w", url }), { ok: true, dataUrl: "data:image/png;base64,AQID" });
    assert.deepEqual(requests[0], [api, { redirect: "manual", headers: { Authorization: "token gho_token", Accept: "application/vnd.github.raw+json" } }]);
    if (redirect) assert.deepEqual(requests[1], ["https://storage.example/signed.png", { redirect: "manual" }]);
    else assert.equal(requests.length, 1);
  }
});

test("renamed repositories keep authentication and raw media type only within the GitHub API", async () => {
  const url = "https://raw.githubusercontent.com/acme/old/main/shot.png";
  const canonical = "https://api.github.com/repositories/12/contents/shot.png?ref=main";
  const requests = [];
  const review = createPullRequestReview({
    exec: fakeGh(() => "token").exec,
    fetch: async (to, init = {}) => {
      assert.ok(init.signal instanceof AbortSignal);
      const { signal: _signal, ...options } = init;
      requests.push([to, options]);
      if (requests.length === 1) return new Response(null, { status: 301, headers: { location: canonical } });
      return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "application/vnd.github.raw+json" } });
    },
  });
  assert.deepEqual(await review.image({ cwd: "/w", url }), { ok: true, dataUrl: "data:image/png;base64,AQID" });
  assert.deepEqual(requests[1], [canonical, { redirect: "manual", headers: { Authorization: "token token", Accept: "application/vnd.github.raw+json" } }]);
  let fetched = 0;
  const loop = createPullRequestReview({
    exec: fakeGh(() => "token").exec,
    fetch: async () => (++fetched, new Response(null, { status: 301, headers: { location: canonical } })),
  });
  assert.deepEqual(await loop.image({ cwd: "/w", url }), { ok: false, message: "GitHub didn't send this image." });
  assert.equal(fetched, 4, "redirect loops are bounded");
});

test("repository images resolve qualified and slash-containing refs before reading the file", async () => {
  for (const [path, names, expectedRef, file] of [
    ["refs/heads/screenshots/pr/shot.png", ["refs/heads/screenshots"], "refs/heads/screenshots", "pr/shot.png"],
    ["refs/tags/release/v2/shot.png", ["refs/tags/release/v2"], "refs/tags/release/v2", "shot.png"],
    ["feature/screens/images/shot.png", ["refs/heads/feature/screens", "refs/heads/feature/screenshots"], "refs/heads/feature/screens", "images/shot.png"],
    ["dead/beef/shot.png", ["refs/heads/dead/beef"], "refs/heads/dead/beef", "shot.png"],
    ["release/images/shot.png", ["refs/tags/release", "refs/heads/release"], "refs/heads/release", "images/shot.png"],
    ["abc123/images/shot.png", [], "abc123", "images/shot.png"],
  ]) {
    const { exec, calls } = fakeGh((args) => (args[0] === "auth" ? "token" : names.map((ref) => ({ ref }))));
    const requests = [];
    const review = createPullRequestReview({
      exec,
      fetch: async (to, init) => {
        assert.ok(init.signal instanceof AbortSignal);
        const { signal: _signal, ...options } = init;
        requests.push([to, options]);
        return new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "application/vnd.github.raw+json" } });
      },
    });
    assert.deepEqual(await review.image({ cwd: "/w", url: `https://raw.githubusercontent.com/acme/app/${path}` }), {
      ok: true,
      dataUrl: "data:image/png;base64,AQID",
    });
    assert.deepEqual(requests, [
      [
        `https://api.github.com/repos/acme/app/contents/${file}?ref=${encodeURIComponent(expectedRef)}`,
        {
          redirect: "manual",
          headers: { Authorization: "token token", Accept: "application/vnd.github.raw+json" },
        },
      ],
    ]);
    assert.equal(calls.filter((args) => args[0] === "api").length, path.startsWith("refs/") ? 1 : 2);
  }
});

test("ref lookup errors and missing files never fall back to another ref or unauthenticated bytes", async () => {
  for (const names of [[], ["refs/heads/feature-extra"], ["refs/heads/feature/screens", "refs/tags/feature"]]) {
    let reads = 0;
    const review = createPullRequestReview({
      exec: fakeGh((args) => (args[0] === "auth" ? "token" : names.map((ref) => ({ ref })))).exec,
      fetch: async (to) => {
        reads++;
        assert.equal(to, "https://api.github.com/repos/acme/app/contents/shot.png?ref=refs%2Fheads%2Ffeature%2Fscreens");
        return new Response(null, { status: 404 });
      },
    });
    assert.deepEqual(await review.image({ cwd: "/w", url: "https://github.com/acme/app/blob/feature/screens/shot.png" }), {
      ok: false,
      message: "GitHub didn't send this image.",
    });
    assert.equal(reads, names.includes("refs/heads/feature/screens") ? 1 : 0);
  }
});

test("a GitHub upload may return image bytes directly; HTML and oversized images still fail", async () => {
  const url = "https://github.com/user-attachments/assets/1a75943a-4133-4d9d-8fa3-99d4a0b689da";
  for (const [type, size, expected] of [
    ["image/png", "3", { ok: true, dataUrl: "data:image/png;base64,AQID" }],
    ["text/html", "3", { ok: false, message: "GitHub didn't send this image." }],
    ["image/png", String(16 * 1024 * 1024), { ok: false, message: "This image is too large to show here." }],
  ]) {
    const review = createPullRequestReview({
      exec: fakeGh(() => "token").exec,
      fetch: async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": type, "content-length": size } }),
    });
    assert.deepEqual(await review.image({ cwd: "/w", url }), expected);
  }
});

test("the PR diff needs real commit ids", async () => {
  const review = createPullRequestReview({ exec: fakeGh(() => ({})).exec });
  assert.deepEqual(await review.diffFiles({ cwd: "/w", base: "main", head: HEAD }), {
    ok: false,
    message: "This PR's commits aren't known yet. Refresh and try again.",
  });
});

test("PR image timeouts and aborts use the image failure message, including redirects and body reads", async () => {
  const url = "https://github.com/user-attachments/assets/1a75943a-4133-4d9d-8fa3-99d4a0b689da";
  for (const name of ["TimeoutError", "AbortError"]) {
    for (const stage of ["initial", "redirect", "body"]) {
      let calls = 0;
      const review = createPullRequestReview({
        exec: fakeGh(() => "token").exec,
        fetch: async (_url, init) => {
          assert.ok(init.signal instanceof AbortSignal);
          if (stage === "redirect" && calls++ === 0) return new Response(null, { status: 302, headers: { location: "https://storage.example/shot.png" } });
          const error = new DOMException("timed out", name);
          if (stage !== "body") throw error;
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.error(error);
              },
            }),
            { headers: { "content-type": "image/png" } },
          );
        },
      });
      assert.deepEqual(await review.image({ cwd: "/w", url }), { ok: false, message: "GitHub didn't send this image." });
    }
  }
});

test("PR images stop and cancel an oversized stream without trusting content-length", async () => {
  const url = "https://github.com/user-attachments/assets/1a75943a-4133-4d9d-8fa3-99d4a0b689da";
  for (const length of [null, "1"]) {
    let cancelled = false;
    let chunks = 0;
    const stream = new ReadableStream(
      {
        pull(controller) {
          chunks++;
          controller.enqueue(new Uint8Array(1024 * 1024));
        },
        cancel() {
          cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const review = createPullRequestReview({
      exec: fakeGh(() => "token").exec,
      fetch: async () => new Response(stream, { headers: { "content-type": "image/png", ...(length ? { "content-length": length } : {}) } }),
    });
    assert.deepEqual(await review.image({ cwd: "/w", url }), { ok: false, message: "This image is too large to show here." });
    assert.equal(cancelled, true);
    assert.equal(chunks, 16);
  }
});
