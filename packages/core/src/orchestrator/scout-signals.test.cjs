const assert = require("node:assert/strict");
const test = require("node:test");
const { createScoutSignals } = require("./scout-signals.cjs");

const NOW = Date.parse("2026-12-15T09:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (days) => new Date(NOW - days * DAY).toISOString();

const graphql = (rollup) =>
  JSON.stringify({
    data: {
      repository: {
        defaultBranchRef: {
          name: "main",
          target: { committedDate: "2026-12-14T07:12:00Z", url: "https://github.com/me/x/commit/abc", statusCheckRollup: rollup },
        },
      },
    },
  });
const FAILING = {
  state: "FAILURE",
  contexts: {
    nodes: [
      {
        kind: "CheckRun",
        name: "test",
        conclusion: "FAILURE",
        detailsUrl: "https://github.com/me/x/actions/runs/777/job/1",
        title: "Tests failed",
        summary: "2 failed",
      },
      { kind: "CheckRun", name: "lint", conclusion: "SUCCESS", detailsUrl: "https://github.com/me/x/actions/runs/777/job/2" },
      { kind: "StatusContext", context: "ci/legacy", state: "ERROR", targetUrl: "https://ci.example/1", description: "timed out" },
    ],
  },
};

function fakeExec({ rollup = FAILING, log = "", fail = [] } = {}) {
  const calls = [];
  const exec = async (command, args, options) => {
    calls.push({ command, args, cwd: options.cwd });
    const key = args[0] === "api" ? "api" : args[0];
    if (fail.includes(key)) throw new Error("gh: rate limited");
    if (args[0] === "api") return { stdout: graphql(rollup) };
    if (args[0] === "run") return { stdout: log };
    throw new Error(`unexpected ${args.join(" ")}`);
  };
  return { exec, calls };
}

const pr = (overrides) => ({
  state: "OPEN",
  isDraft: false,
  authored: true,
  reviewRequested: false,
  number: 1,
  title: "A PR",
  url: "https://github.com/me/x/pull/1",
  updatedAt: ago(0),
  checks: { state: "pass", failed: 0 },
  reviewDecision: null,
  mergeable: "MERGEABLE",
  projects: [{ path: "/p/x" }],
  ...overrides,
});

const signalsFor = (options) => createScoutSignals({ now: () => NOW, ...options });

test("a failing default branch is a CI signal with the failed checks and the tail of the run's log", async () => {
  const lines = Array.from({ length: 200 }, (_, index) => `line ${index}`).join("\n");
  const { exec, calls } = fakeExec({ log: lines });
  const found = await signalsFor({ exec }).collect("/p/x");
  assert.equal(found.length, 1);
  const [ci] = found;
  assert.deepEqual([ci.kind, ci.branch, ci.since, ci.url], ["ci", "main", "2026-12-14T07:12:00Z", "https://github.com/me/x/commit/abc"]);
  assert.deepEqual(
    ci.checks.map((check) => check.name),
    ["test", "ci/legacy"],
  );
  assert.equal(ci.checks[0].summary, "2 failed");
  assert.equal(ci.checks[0].log.split("\n").length, 60);
  assert.ok(ci.checks[0].log.endsWith("line 199"));
  assert.equal(ci.checks[1].log, undefined, "a status without a GitHub Actions run has no log");
  assert.deepEqual(calls[1].args, ["run", "view", "777", "--log-failed"]);
  assert.equal(calls[1].cwd, "/p/x");
  assert.deepEqual(calls[0].args.slice(0, 5), ["api", "graphql", "-F", "owner={owner}", "-F"]);
});

test("a log is capped at four thousand characters", async () => {
  const { exec } = fakeExec({ log: Array.from({ length: 60 }, () => "x".repeat(200)).join("\n") });
  const [ci] = await signalsFor({ exec }).collect("/p/x");
  assert.equal(ci.checks[0].log.length, 4000);
});

test("a passing or pending default branch is no signal, and a failing log read still reports the check", async () => {
  for (const rollup of [{ state: "SUCCESS", contexts: { nodes: [] } }, { state: "PENDING", contexts: { nodes: [] } }, null]) {
    assert.deepEqual(await signalsFor({ exec: fakeExec({ rollup }).exec }).collect("/p/x"), []);
  }
  const [ci] = await signalsFor({ exec: fakeExec({ fail: ["run"] }).exec }).collect("/p/x");
  assert.equal(ci.checks[0].log, undefined);
});

test("at most two runs' logs are tried, once per run, even when the reads fail", async () => {
  const node = (name, run) => ({ kind: "CheckRun", name, conclusion: "FAILURE", detailsUrl: `https://github.com/me/x/actions/runs/${run}/job/1` });
  const rollup = { state: "FAILURE", contexts: { nodes: [node("a", 1), node("b", 1), node("c", 2), node("d", 3)] } };
  for (const fail of [[], ["run"]]) {
    const { exec, calls } = fakeExec({ rollup, log: "boom", fail });
    const [ci] = await signalsFor({ exec }).collect("/p/x");
    assert.deepEqual(
      calls.filter((call) => call.args[0] === "run").map((call) => call.args[2]),
      ["1", "2"],
    );
    assert.deepEqual(
      ci.checks.map((check) => check.log),
      fail.length ? [undefined, undefined, undefined, undefined] : ["boom", undefined, "boom", undefined],
      "a run's log is on its first check only",
    );
  }
});

test("the owner's PRs with failing checks, changes requested, conflicts or three idle days are signals", async () => {
  const items = [
    pr({ number: 1, checks: { state: "fail", failed: 2 } }),
    pr({ number: 2, reviewDecision: "CHANGES_REQUESTED" }),
    pr({ number: 3, mergeable: "CONFLICTING" }),
    pr({ number: 4, updatedAt: ago(4) }),
    pr({ number: 5, updatedAt: ago(2) }),
    pr({ number: 6, isDraft: true, mergeable: "CONFLICTING" }),
    pr({ number: 7, authored: false, mergeable: "CONFLICTING" }),
    pr({ number: 8, mergeable: "CONFLICTING", projects: [{ path: "/p/other" }] }),
    pr({ number: 9, mergeable: "CONFLICTING", state: "MERGED" }),
  ];
  const found = await signalsFor({ exec: fakeExec({ rollup: null }).exec, pullRequests: async () => items }).collect("/p/x");
  assert.deepEqual(
    found.map((signal) => [signal.kind, signal.number, signal.problem]),
    [
      ["pr", 1, "its checks are failing"],
      ["pr", 2, "changes were requested"],
      ["pr", 3, "it has merge conflicts"],
      ["pr", 4, "no update for 4 days"],
    ],
  );
});

test("a review requested of the owner a day ago is a signal; a fresh one is not", async () => {
  const items = [
    pr({ number: 11, authored: false, reviewRequested: true, updatedAt: ago(2) }),
    pr({ number: 12, authored: false, reviewRequested: true, updatedAt: ago(0.2) }),
    pr({ number: 13, authored: false, reviewRequested: false, updatedAt: ago(5) }),
  ];
  const found = await signalsFor({ exec: fakeExec({ rollup: null }).exec, pullRequests: async () => items }).collect("/p/x");
  assert.deepEqual(
    found.map((signal) => [signal.kind, signal.number, signal.problem]),
    [["review", 11, "your review has been waiting 2 days"]],
  );
});

test("assigned issues are signals, capped at five", async () => {
  const issues = {
    list: async (path, query) => (
      assert.deepEqual([path, query], ["/p/x", "assignee:@me"]),
      { issues: Array.from({ length: 8 }, (_, index) => ({ number: index + 1, title: `Issue ${index + 1}`, url: `u${index + 1}` })) }
    ),
  };
  const found = await signalsFor({ exec: fakeExec({ rollup: null }).exec, issues }).collect("/p/x");
  assert.equal(found.length, 5);
  assert.deepEqual(found[0], { kind: "issue", number: 1, title: "Issue 1", url: "u1" });
});

test("a read that fails leaves out its signals and never throws", async () => {
  const boom = async () => {
    throw new Error("no gh");
  };
  const found = await signalsFor({
    exec: fakeExec({ fail: ["api"] }).exec,
    pullRequests: boom,
    issues: { list: boom },
  }).collect("/p/x");
  assert.deepEqual(found, []);
  const garbled = await signalsFor({
    exec: async () => ({ stdout: "not json" }),
    issues: { list: async () => ({ error: "Issues are turned off", code: "issues-off" }) },
  }).collect("/p/x");
  assert.deepEqual(garbled, []);
});
