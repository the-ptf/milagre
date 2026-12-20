const test = require("node:test");
const assert = require("node:assert/strict");
const { parsePullRequestUrl, readPullRequestSnapshot, diffSnapshots, BABYSIT_MARKER } = require("./pull-request-watch.cjs");

const settings = (patch = {}) => ({
  wake: ["comments", "checks", "conflicts", "behind"],
  stopWhenGreen: true,
  ...patch,
});

const snapshot = (patch = {}) => ({
  state: "OPEN",
  isDraft: false,
  reviewDecision: null,
  mergeable: "MERGEABLE",
  mergeState: "CLEAN",
  headRef: "feature",
  headOid: "a1",
  baseRef: "main",
  behindBy: 0,
  failingChecks: [],
  pendingChecks: 0,
  totalChecks: 0,
  comments: [],
  unresolvedThreads: [],
  ...patch,
});

const comment = (id, body = "please rename this", author = "alice", threadId = null) => ({ id, body, author, threadId });

test("parsePullRequestUrl handles GHE hosts", () => {
  assert.deepEqual(parsePullRequestUrl("https://github.com/o/r/pull/12"), { repo: "github.com/o/r", number: 12 });
  assert.deepEqual(parsePullRequestUrl("https://ghe.example.com/team/app/pull/7/files"), { repo: "ghe.example.com/team/app", number: 7 });
  assert.equal(parsePullRequestUrl("https://github.com/o/r/issues/12"), null);
  assert.equal(parsePullRequestUrl("not a url"), null);
});

test("new comment wakes", () => {
  const prev = snapshot({ comments: [comment("c1")] });
  const next = snapshot({ comments: [comment("c1"), comment("c2", "Looks off, can you check the loop?", "bob")] });
  const { changes, stop } = diffSnapshots(prev, next, settings({ stopWhenGreen: false }));
  assert.deepEqual(changes, [{ id: "comment:c2", text: "Comment from @bob: Looks off, can you check the loop?" }]);
  assert.equal(stop, null);
});

test("a review or a review thread's comment is a review comment, a top-level one only a comment", () => {
  const next = snapshot({
    comments: [comment("c1", "top level"), { ...comment("r1", "needs work", "bob"), review: true }, comment("t1", "inline", "carol", "T_1")],
  });
  assert.deepEqual(
    diffSnapshots(snapshot(), next, settings()).changes.map((change) => change.text),
    ["Comment from @alice: top level", "Review comment from @bob: needs work", "Review comment from @carol: inline"],
  );
});

test("long comments are cut to 200 characters", () => {
  const { changes } = diffSnapshots(snapshot(), snapshot({ comments: [comment("c1", "x".repeat(500))] }), settings());
  assert.equal(changes[0].text, `Comment from @alice: ${"x".repeat(200)}`);
});

test("marked comment is ignored", () => {
  const next = snapshot({ comments: [comment("c1", `Fixed it.\n${BABYSIT_MARKER}`)] });
  assert.equal(BABYSIT_MARKER, "<!-- milagre-babysit -->");
  assert.deepEqual(diffSnapshots(snapshot(), next, settings()).changes, []);
});

test("comment wake off ignores comments", () => {
  const next = snapshot({ comments: [comment("c1")] });
  assert.deepEqual(diffSnapshots(snapshot(), next, settings({ wake: ["checks"] })).changes, []);
});

test("check turning red wakes once", () => {
  const prev = snapshot();
  const red = snapshot({ failingChecks: ["build"] });
  assert.deepEqual(diffSnapshots(prev, red, settings()).changes, [{ id: "check:build", text: "Check failed: build" }]);
  assert.deepEqual(diffSnapshots(red, red, settings()).changes, []);
});

test("conflict wakes once", () => {
  const conflicting = snapshot({ mergeable: "CONFLICTING", mergeState: "DIRTY" });
  assert.deepEqual(diffSnapshots(snapshot(), conflicting, settings()).changes, [{ id: "conflict", text: "Merge conflicts with main" }]);
  assert.deepEqual(diffSnapshots(conflicting, conflicting, settings()).changes, []);
  assert.deepEqual(diffSnapshots(snapshot(), conflicting, settings({ wake: ["comments"] })).changes, []);
});

test("behind wakes once, from the merge state or the compare count", () => {
  const behind = snapshot({ mergeState: "BEHIND" });
  assert.deepEqual(diffSnapshots(snapshot(), behind, settings()).changes, [{ id: "behind", text: "Branch is behind main" }]);
  assert.deepEqual(diffSnapshots(behind, behind, settings()).changes, []);
  const counted = snapshot({ behindBy: 3 });
  assert.deepEqual(diffSnapshots(snapshot(), counted, settings()).changes, [{ id: "behind", text: "Branch is behind main" }]);
  assert.deepEqual(diffSnapshots(snapshot(), behind, settings({ wake: ["checks"] })).changes, []);
});

test("first snapshot is a baseline", () => {
  const next = snapshot({
    comments: [comment("c1")],
    failingChecks: ["build"],
    mergeable: "CONFLICTING",
    mergeState: "BEHIND",
  });
  const { changes } = diffSnapshots(undefined, next, settings());
  assert.deepEqual(
    changes.map((change) => change.id),
    ["check:build", "conflict"],
  );
});

test("merged stops", () => {
  assert.equal(diffSnapshots(snapshot(), snapshot({ state: "MERGED" }), settings()).stop, "closed");
  assert.equal(diffSnapshots(snapshot(), snapshot({ state: "CLOSED" }), settings()).stop, "closed");
});

test("green and approved stops", () => {
  assert.equal(diffSnapshots(snapshot(), snapshot({ reviewDecision: "APPROVED", totalChecks: 3 }), settings()).stop, "green");
});

test("green with no review required stops", () => {
  assert.equal(diffSnapshots(snapshot(), snapshot({ reviewDecision: null, totalChecks: 3 }), settings()).stop, "green");
});

test("a draft never stops green", () => {
  assert.equal(diffSnapshots(snapshot(), snapshot({ isDraft: true, reviewDecision: "APPROVED", totalChecks: 3 }), settings()).stop, null);
  assert.equal(diffSnapshots(snapshot({ isDraft: true }), snapshot({ isDraft: true, state: "CLOSED" }), settings()).stop, "closed");
});

test("baseline never stops green", () => {
  assert.equal(diffSnapshots(undefined, snapshot({ reviewDecision: "APPROVED", totalChecks: 3 }), settings()).stop, null);
});

test("conflicting PR does not stop green", () => {
  const conflicting = snapshot({ mergeable: "CONFLICTING", mergeState: "DIRTY", reviewDecision: "APPROVED", totalChecks: 3 });
  const { changes, stop } = diffSnapshots(snapshot(), conflicting, settings());
  assert.deepEqual(changes, [{ id: "conflict", text: "Merge conflicts with main" }]);
  assert.equal(stop, null);
});

test("no checks and no approval does not stop green", () => {
  assert.equal(diffSnapshots(snapshot(), snapshot({ reviewDecision: null, totalChecks: 0 }), settings()).stop, null);
  assert.equal(diffSnapshots(snapshot(), snapshot({ reviewDecision: "APPROVED", totalChecks: 0 }), settings()).stop, "green");
});

test("green does not stop when stopWhenGreen is off, or checks, threads are open", () => {
  assert.equal(diffSnapshots(snapshot(), snapshot({ totalChecks: 3 }), settings({ stopWhenGreen: false })).stop, null);
  assert.equal(diffSnapshots(snapshot(), snapshot({ pendingChecks: 1, totalChecks: 3 }), settings()).stop, null);
  assert.equal(diffSnapshots(snapshot(), snapshot({ failingChecks: ["build"], totalChecks: 1 }), settings()).stop, null);
  assert.equal(diffSnapshots(snapshot(), snapshot({ unresolvedThreads: ["t1"], totalChecks: 3 }), settings()).stop, null);
});

test("REVIEW_REQUIRED does not stop", () => {
  assert.equal(diffSnapshots(snapshot(), snapshot({ reviewDecision: "REVIEW_REQUIRED" }), settings()).stop, null);
  assert.equal(diffSnapshots(snapshot(), snapshot({ reviewDecision: "CHANGES_REQUESTED" }), settings()).stop, null);
});

const VIEW = {
  state: "OPEN",
  isDraft: true,
  reviewDecision: "REVIEW_REQUIRED",
  mergeStateStatus: "CLEAN",
  mergeable: "MERGEABLE",
  headRefName: "feature",
  headRefOid: "0123abc",
  baseRefName: "main",
  statusCheckRollup: [
    { __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "FAILURE" },
    { __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "FAILURE" },
    { __typename: "CheckRun", name: "lint", status: "COMPLETED", conclusion: "SUCCESS" },
    { __typename: "CheckRun", name: "e2e", status: "IN_PROGRESS", conclusion: "" },
    { __typename: "CheckRun", name: "deploy", status: "COMPLETED", conclusion: "TIMED_OUT" },
    { __typename: "StatusContext", context: "ci/legacy", state: "ERROR" },
    { __typename: "StatusContext", context: "ci/queued", state: "PENDING" },
    { __typename: "StatusContext", context: "ci/ok", state: "SUCCESS" },
  ],
  comments: [{ id: "IC_1", body: "top level", author: { login: "alice" } }],
  reviews: [
    { id: "PRR_1", body: "needs work", author: { login: "bob" } },
    { id: "PRR_2", body: "", author: { login: "bob" } },
  ],
};

const THREADS = {
  data: {
    repository: {
      pullRequest: {
        reviewThreads: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [
            { id: "T_1", isResolved: false, comments: { nodes: [{ id: "RC_1", body: "inline", author: { login: "carol" } }] } },
            { id: "T_2", isResolved: true, comments: { nodes: [{ id: "RC_2", body: "done", author: null }] } },
          ],
        },
      },
    },
  },
};

function fakeExec(overrides = {}) {
  const calls = [];
  const exec = async (command, args, options) => {
    calls.push({ command, args, options });
    assert.equal(command, "gh");
    if (args[0] === "pr") return { stdout: JSON.stringify({ ...VIEW, ...overrides.view }), stderr: "" };
    if (args[0] === "api" && args[1] === "graphql") return { stdout: JSON.stringify(overrides.threads?.(args) ?? THREADS), stderr: "" };
    if (args[0] === "api") {
      if (overrides.compareError) throw overrides.compareError;
      return { stdout: `${overrides.behindBy ?? 0}\n`, stderr: "" };
    }
    throw new Error(`unexpected gh call ${args.join(" ")}`);
  };
  return { exec, calls };
}

test("a later successful Actions run supersedes a cancellation only for the same workflow and job", async () => {
  const job = (run, conclusion) => ({
    name: "policy",
    workflowName: "PR policy",
    status: "COMPLETED",
    conclusion,
    detailsUrl: `https://github.com/o/r/actions/runs/${run}/job/123`,
  });
  const cancelled = job(2, "CANCELLED");
  const passed = job(3, "SUCCESS");
  const failures = async (...statusCheckRollup) => {
    const { exec } = fakeExec({ view: { statusCheckRollup } });
    return (await readPullRequestSnapshot({ repo: "github.com/o/r", number: 12 }, { exec })).failingChecks;
  };
  assert.deepEqual(await failures(passed, cancelled), []);
  assert.deepEqual(await failures(cancelled, job(1, "SUCCESS")), ["policy"]);
  assert.deepEqual(await failures(cancelled, { ...passed, workflowName: "Other" }), ["policy"]);
  assert.deepEqual(await failures(cancelled, { ...passed, name: "unit" }), ["policy"]);
  assert.deepEqual(await failures(cancelled, { ...passed, detailsUrl: undefined }), ["policy"]);
  assert.deepEqual(await failures(job(2, "FAILURE"), passed), ["policy"]);
});

test("readPullRequestSnapshot reads the PR, its threads and its checks", async () => {
  const { exec, calls } = fakeExec();
  const result = await readPullRequestSnapshot({ repo: "ghe.example.com/o/r", number: 12 }, { exec, env: { PATH: "/bin" }, settings: settings() });
  assert.deepEqual(result, {
    state: "OPEN",
    isDraft: true,
    reviewDecision: "REVIEW_REQUIRED",
    mergeable: "MERGEABLE",
    mergeState: "CLEAN",
    headRef: "feature",
    headOid: "0123abc",
    baseRef: "main",
    behindBy: 0,
    failingChecks: ["build", "deploy", "ci/legacy"],
    pendingChecks: 2,
    totalChecks: 7,
    comments: [
      { id: "IC_1", body: "top level", author: "alice", threadId: null },
      { id: "PRR_1", body: "needs work", author: "bob", threadId: null, review: true },
      { id: "RC_1", body: "inline", author: "carol", threadId: "T_1" },
      { id: "RC_2", body: "done", author: "ghost", threadId: "T_2" },
    ],
    unresolvedThreads: ["T_1"],
  });
  const view = calls.find((call) => call.args[0] === "pr");
  assert.deepEqual(view.args.slice(0, 5), ["pr", "view", "12", "-R", "ghe.example.com/o/r"]);
  assert.ok(
    view.args.includes("state,isDraft,reviewDecision,mergeStateStatus,mergeable,statusCheckRollup,headRefName,headRefOid,baseRefName,comments,reviews"),
  );
  assert.equal(view.options.env.GH_PROMPT_DISABLED, "1");
  assert.equal(view.options.env.PATH, "/bin");
  const graphql = calls.find((call) => call.args[1] === "graphql");
  assert.ok(graphql.args.join(" ").includes("--hostname ghe.example.com"));
  assert.ok(graphql.args.includes("owner=o") && graphql.args.includes("name=r") && graphql.args.includes("number=12"));
  const compare = calls.find((call) => call.args[1]?.startsWith("repos/"));
  assert.deepEqual(compare.args, ["api", "repos/o/r/compare/main...feature", "--hostname", "ghe.example.com", "--jq", ".behind_by"]);
});

test("behind via compare wakes", async () => {
  const { exec } = fakeExec({ behindBy: 4 });
  const next = await readPullRequestSnapshot({ repo: "github.com/o/r", number: 1 }, { exec, settings: settings() });
  assert.equal(next.behindBy, 4);
  const prev = { ...next, behindBy: 0 };
  assert.deepEqual(diffSnapshots(prev, next, settings()).changes, [{ id: "behind", text: "Branch is behind main" }]);
});

test("the compare call is skipped when the PR is already BEHIND or behind is not watched", async () => {
  const behind = fakeExec({ view: { mergeStateStatus: "BEHIND" } });
  const snap = await readPullRequestSnapshot({ repo: "github.com/o/r", number: 1 }, { exec: behind.exec, settings: settings() });
  assert.equal(snap.mergeState, "BEHIND");
  assert.equal(
    behind.calls.some((call) => call.args[1]?.startsWith("repos/")),
    false,
  );
  const off = fakeExec();
  await readPullRequestSnapshot({ repo: "github.com/o/r", number: 1 }, { exec: off.exec, settings: settings({ wake: ["comments"] }) });
  assert.equal(
    off.calls.some((call) => call.args[1]?.startsWith("repos/")),
    false,
  );
});

async function missingGh() {
  throw Object.assign(new Error("boom"), { code: "ENOENT" });
}

test("a failed compare leaves behindBy at zero; a failed view throws gh's message", async () => {
  const tolerant = fakeExec({ compareError: Object.assign(new Error("404"), { stderr: "gh: Not Found" }) });
  const snap = await readPullRequestSnapshot({ repo: "github.com/o/r", number: 1 }, { exec: tolerant.exec, settings: settings() });
  assert.equal(snap.behindBy, 0);
  await assert.rejects(readPullRequestSnapshot({ repo: "github.com/o/r", number: 1 }, { exec: missingGh }), /Install the GitHub CLI/);
});

test("a babysit read asks again after GitHub times out, and reports a timeout without GitHub's error page", async () => {
  const noWait = { sleep: async () => {} };
  const gatewayTimeout = () =>
    Object.assign(new Error("exit 1"), {
      code: 1,
      stderr: 'non-200 OK status code: 504 Gateway Timeout body: "<!DOCTYPE html>\\r\\n<html>\\r\\n <head>\\r\\n <title>Unicorn! &middot; GitHub</title>"',
    });
  let failures = 1;
  const { exec: steady } = fakeExec();
  const flaky = async (command, args, options) => (args[0] === "pr" && failures-- > 0 ? Promise.reject(gatewayTimeout()) : steady(command, args, options));
  const snap = await readPullRequestSnapshot({ repo: "github.com/o/r", number: 1 }, { exec: flaky, settings: settings(), retry: noWait });
  assert.equal(snap.state, "OPEN");
  const down = async () => Promise.reject(gatewayTimeout());
  await assert.rejects(readPullRequestSnapshot({ repo: "github.com/o/r", number: 1 }, { exec: down, settings: settings(), retry: noWait }), {
    message: "GitHub didn't answer in time (HTTP 504). Try again in a moment.",
  });
});

test("merge uses the watched repository and GitHub's SHA check and requires a merge receipt", async () => {
  const { mergeWatchedPullRequest } = require("./pull-request-watch.cjs");
  const head = "a".repeat(40);
  const pr = { repo: "github.com/acme/app", number: 7, head };
  const exec = async (command, args) => {
    assert.equal(command, "gh");
    assert.ok(args.includes("repos/acme/app/pulls/7/merge"));
    assert.ok(args.includes(`sha=${head}`));
    return { stdout: '{"merged":true}' };
  };
  await mergeWatchedPullRequest(pr, { exec });
  await assert.rejects(
    mergeWatchedPullRequest(pr, { exec: async () => ({ stdout: '{"merged":false,"message":"Hook rejected the merge"}' }) }),
    /Hook rejected the merge/,
  );
  await assert.rejects(mergeWatchedPullRequest(pr, { exec: async () => ({ stdout: '{"merged":false}' }) }), /did not merge/);
});

test("readiness includes unresolved threads and comments past the first hundred", async () => {
  const { isGreen } = require("./pull-request-watch.cjs");
  const { exec, calls } = fakeExec({
    view: { isDraft: false, reviewDecision: "APPROVED", statusCheckRollup: [] },
    threads(args) {
      const last = args.includes("after=next");
      const nodes = last
        ? [{ id: "pending", isResolved: false, comments: { nodes: [{ id: "late", body: "Please fix" }] } }]
        : Array.from({ length: 100 }, (_, index) => ({ id: String(index), isResolved: true }));
      const reviewThreads = { nodes, pageInfo: { hasNextPage: !last, endCursor: last ? null : "next" } };
      return { data: { repository: { pullRequest: { reviewThreads } } } };
    },
  });
  const result = await readPullRequestSnapshot({ repo: "github.com/o/r", number: 12 }, { exec });
  assert.equal(calls.filter((call) => call.args[1] === "graphql").length, 2);
  assert.deepEqual(result.unresolvedThreads, ["pending"]);
  assert.ok(result.comments.some((comment) => comment.id === "late"));
  assert.equal(isGreen(result), false);
  assert.equal(isGreen({ ...result, unresolvedThreads: [] }), true);
});

test("merge confirmation accepts pre-receive hooks and still checks the head and reviews", async () => {
  const view = { ...VIEW, updatedAt: "2026-01-01T00:00:00Z", reviewDecision: "APPROVED", mergeStateStatus: "HAS_HOOKS", isDraft: false, statusCheckRollup: [] };
  for (const change of [null, { headRefOid: "456def" }, { reviewDecision: "CHANGES_REQUESTED" }]) {
    const { exec } = fakeExec({
      view,
      threads: () => ({ data: { repository: { pullRequest: { ...view, ...change, reviewThreads: { nodes: [], pageInfo: { hasNextPage: false } } } } } }),
    });
    const result = readPullRequestSnapshot({ repo: "github.com/o/r", number: 12 }, { exec, confirming: true });
    if (change) await assert.rejects(result, /still ready/);
    else assert.equal((await result).mergeState, "HAS_HOOKS");
  }
});

test("merge confirmation rejects a change while paging through reviews on the same commit", async () => {
  const view = { ...VIEW, updatedAt: "2026-01-01T00:00:00Z", reviewDecision: "", isDraft: false };
  const pr = { repo: "github.com/o/r", number: 12 };
  for (const change of [null, { reviewDecision: "CHANGES_REQUESTED" }, { updatedAt: "2026-01-01T00:00:01Z" }, { mergeStateStatus: "BLOCKED" }]) {
    const { exec } = fakeExec({
      view,
      threads(args) {
        const last = args.includes("after=next");
        const reviewThreads = { nodes: [], pageInfo: { hasNextPage: !last, endCursor: last ? null : "next" } };
        const pullRequest = { ...view, reviewDecision: null, ...(last ? change : {}), reviewThreads };
        return { data: { repository: { pullRequest } } };
      },
    });
    const result = readPullRequestSnapshot(pr, { exec, confirming: true });
    if (change) await assert.rejects(result, /still ready/);
    else assert.equal((await result).headOid, view.headRefOid);
  }
});

test("missing or repeating review thread pages cannot authorize a merge", async () => {
  for (const pageInfo of [undefined, { hasNextPage: true }, { hasNextPage: true, endCursor: "same" }]) {
    const { exec } = fakeExec({ threads: () => ({ data: { repository: { pullRequest: { reviewThreads: { nodes: [], pageInfo } } } } }) });
    await assert.rejects(readPullRequestSnapshot({ repo: "github.com/o/r", number: 12 }, { exec }), /review threads/);
  }
});

function mergeChat({ decision = "approve-merge", stopDuringRead, initial = {}, latest = {}, url = "https://github.com/o/r/pull/12" } = {}) {
  const { createMergeApproval } = require("../merge-approval.cjs");
  const { PendingPermissions } = require("../agents/permissions.cjs");
  const events = [];
  const merges = [];
  const permissions = new PendingPermissions((event) => events.push(event));
  permissions.setMode("full");
  const chats = { runs: { chat: { startedAt: 1 } }, activeTurn: () => ({}) };
  const head = "1".repeat(40);
  const versions = [initial, latest];
  const approval = createMergeApproval({
    chatWorktrees: async () => [{ path: "/project" }],
    chats,
    agents: {
      isTurnActive: () => true,
      respondToPermission: (_chat, requestId, answer) => permissions.resolve(requestId, answer),
      askApproval: (id, request, options) => {
        assert.equal(id, "chat");
        return new Promise((resolve) => {
          permissions.add(request, resolve, options);
          permissions.setMode("full");
          assert.equal(merges.length, 0);
          for (const generic of ["allow", "allow-for-chat"]) assert.equal(approval.respond(id, request.requestId, generic), false);
          if (decision === "cancelled") permissions.resolve(request.requestId, decision);
          else assert.equal(approval.respond(id, request.requestId, decision), true);
          assert.equal(approval.respond(id, request.requestId, "approve-merge"), false);
        });
      },
    },
    branch: async () => ({ pr: { url, state: "OPEN", isDraft: false, title: "Fix search" } }),
    read: async (target, options) => {
      assert.deepEqual(target, { repo: "github.com/o/r", number: 12 });
      assert.equal(options.confirming, true);
      if (stopDuringRead === 3 - versions.length) approval.cancel("chat");
      return snapshot({ totalChecks: 1, headOid: head, ...versions.shift() });
    },
    merge: async (target) => merges.push(target),
  });
  const tool = approval.tool("chat");
  return { approval, run: () => tool.run({ url: "https://github.com/o/r/pull/12" }), events, merges, versions, head };
}

test("a Chat waits even in Full and merges only the approved PR and commit, once", async () => {
  const chat = mergeChat();
  const result = chat.run();
  await assert.rejects(chat.run(), /already/);
  const reply = await result;
  assert.ok(reply.includes("GitHub merged https://github.com/o/r/pull/12"));
  assert.doesNotMatch(reply, /\bmain\b/);
  assert.equal(chat.events[0].kind, "merge");
  assert.equal(chat.events[0].allowForChat, false);
  assert.match(chat.events[0].title, /o\/r#12 into main/);
  assert.equal(chat.versions.length, 0);
  assert.deepEqual(chat.merges, [{ repo: "github.com/o/r", number: 12, head: chat.head }]);
});

test("no merge on refusal or cancellation, no prompt for a different PR or one that is not ready", async () => {
  for (const decision of ["deny", "cancelled"]) {
    const chat = mergeChat({ decision });
    assert.match(await chat.run(), /not approved/);
    assert.equal(chat.versions.length, 1);
    assert.deepEqual(chat.merges, []);
  }
  for (const initial of [
    { state: "MERGED" },
    { isDraft: true },
    { pendingChecks: 1 },
    { unresolvedThreads: ["t"] },
    { mergeState: "BLOCKED" },
    { reviewDecision: "CHANGES_REQUESTED" },
  ]) {
    const chat = mergeChat({ initial });
    await assert.rejects(chat.run(), /before asking/);
    assert.deepEqual(chat.events, []);
    assert.deepEqual(chat.merges, []);
  }
  const other = mergeChat({ url: "https://github.com/o/r/pull/13" });
  await assert.rejects(other.run(), /in this Chat/);
  assert.deepEqual(other.events, []);
});

test("approval expires when the head, target branch or readiness changes", async () => {
  for (const latest of [{ headOid: "2".repeat(40) }, { baseRef: "release" }, { failingChecks: ["test"] }, { state: "CLOSED" }]) {
    const chat = mergeChat({ latest });
    await assert.rejects(chat.run(), /fresh approval/);
    assert.deepEqual(chat.merges, []);
  }
});

test("Stop during either GitHub read prevents a merge even while the provider still reports an active turn", async () => {
  for (const stopDuringRead of [1, 2]) {
    const chat = mergeChat({ stopDuringRead });
    await assert.rejects(chat.run(), /Do not merge/);
    assert.equal(chat.events.filter((event) => event.type === "permission-request").length, stopDuringRead - 1);
    assert.deepEqual(chat.merges, []);
  }
});

test("a stopping turn cannot ask again during cleanup, and a new turn can ask", async () => {
  const chat = mergeChat();
  chat.approval.cancel("chat");
  await assert.rejects(chat.run(), /stopping/);
  assert.deepEqual(chat.events, []);
  chat.approval.observe("chat", { type: "turn-cancelled", limitResumeAborted: true });
  assert.match(await chat.run(), /GitHub merged/);
});
