import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checksProgress,
  checksRow,
  checksSummary,
  conflictsRow,
  mergeStatus,
  notInPrLabel,
  openThreads,
  primaryAction,
  pullRequestActivity,
  reviewsRow,
  threadFixMessage,
  type PullRequestCheck,
  type PullRequestDetail,
  type PullRequestThread,
} from "./pull-request-review.ts";

const base: PullRequestDetail = {
  number: 7,
  url: "https://github.com/a/b/pull/7",
  title: "fix",
  body: "",
  state: "OPEN",
  isDraft: false,
  author: "v",
  createdAt: "",
  updatedAt: "",
  baseRefName: "main",
  headRefName: "x",
  headRefOid: "a",
  baseRefOid: "b",
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  mergeStateStatus: "CLEAN",
  reviewDecision: "APPROVED",
  autoMerge: null,
  viewerCanMergeAsAdmin: false,
  viewerIsAuthor: true,
  checks: [
    { name: "unit", outcome: "pass" },
    { name: "smoke", outcome: "skipped" },
  ],
  reviewers: [{ login: "marcos", state: "APPROVED" }],
  labels: [],
  commits: [],
  files: [],
  threads: [],
  comments: [],
  pendingReview: null,
};

test("mergeStatus: ready reads the way the merge card shows it", () => {
  assert.deepEqual(mergeStatus(base), { tone: "ready", title: "Ready to merge", detail: "Checks passed · 1 approval · no conflicts" });
});
test("mergeStatus: conflicts outrank failing checks, which outrank a change request", () => {
  const failing = { ...base, checks: [{ name: "lint", outcome: "fail" as const }, ...base.checks] };
  assert.equal(mergeStatus({ ...failing, mergeStateStatus: "DIRTY" }).title, "Conflicts");
  assert.deepEqual(mergeStatus({ ...failing, mergeStateStatus: "BLOCKED" }), { tone: "blocked", title: "Checks failing", detail: "1 check failed of 3" });
  assert.equal(
    mergeStatus({ ...base, reviewDecision: "CHANGES_REQUESTED", reviewers: [{ login: "j", state: "CHANGES_REQUESTED" }] }).detail,
    "j asked for changes",
  );
});
test("mergeStatus: drafts, merged and closed PRs say so", () => {
  assert.equal(mergeStatus({ ...base, isDraft: true }).tone, "draft");
  assert.equal(mergeStatus({ ...base, state: "MERGED" }).detail, "Merged into main");
  assert.equal(mergeStatus({ ...base, state: "CLOSED" }).tone, "closed");
});

test("checksSummary and openThreads", () => {
  assert.equal(checksSummary([...base.checks, { name: "x", outcome: "running" }]), "1 running · 1 passed · 1 skipped");
  const comment = { id: "c", author: "j", body: "?", createdAt: "" };
  assert.deepEqual(
    openThreads({
      ...base,
      threads: [
        { id: "1", path: "a", line: 1, side: "RIGHT", resolved: false, outdated: false, comments: [comment] },
        { id: "2", path: "a", line: 2, side: "RIGHT", resolved: true, outdated: false, comments: [comment] },
        { id: "3", path: "a", line: 3, side: "RIGHT", resolved: false, outdated: false, comments: [{ ...comment, pending: true }] },
      ],
    }).map((thread) => thread.id),
    ["1"],
  );
});

test("notInPrLabel names the files and commits an open PR doesn't have", () => {
  assert.equal(notInPrLabel(2, 1), "2 files · 1 commit");
  assert.equal(notInPrLabel(0, 3), "3 commits");
  assert.equal(notInPrLabel(1, 0), "1 file");
  assert.equal(notInPrLabel(0, 0), "");
});

test("a thread's Fix in Chat message carries where and what", () => {
  const thread: PullRequestThread = {
    id: "T1",
    path: "src/a.ts",
    line: 2,
    side: "RIGHT",
    resolved: false,
    outdated: false,
    comments: [{ id: "C1", author: "jefo3", body: "Wait for the picker?", createdAt: "2026-10-25T10:00:00Z" }],
  };
  const message = threadFixMessage({ number: 673 }, thread);
  assert.match(message, /PR #673, at src\/a\.ts:2/);
  assert.match(message, /jefo3 wrote:\n> Wait for the picker\?/);
});

const checks = (...outcomes: PullRequestCheck["outcome"][]) => outcomes.map((outcome, index) => ({ name: `c${index}`, outcome }));

test("checksProgress: failing first, then running, then passed", () => {
  assert.deepEqual(checksProgress(checks("pass", "neutral", "skipped", "running", "fail")), {
    passed: 2,
    failed: 1,
    running: 1,
    skipped: 1,
    total: 5,
    label: "1 of 5 failing · 1 running",
    tone: "fail",
  });
  assert.equal(checksProgress(checks("pass", "running", "running")).label, "1 of 3 done");
  assert.equal(checksProgress(checks("pass", "running")).tone, "running");
  assert.deepEqual([checksProgress(checks("pass", "neutral", "skipped")).label, checksProgress(checks("pass")).tone], ["2 passed · 1 skipped", "pass"]);
  assert.equal(checksProgress(checks("pass", "pass")).label, "2 passed");
  assert.equal(checksProgress(checks("pass", "skipped")).label, checksSummary(checks("pass", "skipped")));
  assert.deepEqual(checksProgress([]), { passed: 0, failed: 0, running: 0, skipped: 0, total: 0, label: "", tone: "none" });
});

test("the status card rows read checks, reviews and conflicts", () => {
  const checks = [
    { name: "a", outcome: "pass" as const },
    { name: "b", outcome: "running" as const },
    { name: "c", outcome: "fail" as const },
    { name: "d", outcome: "fail" as const },
  ];
  assert.deepEqual(checksRow(checks), { tone: "fail", title: "2 checks failed", trailing: "3 of 4" });
  assert.deepEqual(checksRow(checks.slice(0, 2)), { tone: "running", title: "Checks running", trailing: "1 of 2" });
  assert.deepEqual(checksRow(base.checks), { tone: "pass", title: "Checks passed", trailing: "2 of 2" });
  assert.equal(checksRow([]).title, "No checks");
  assert.deepEqual(reviewsRow(base), { tone: "pass", title: "Approved by marcos", trailing: "1 of 1 reviewer" });
  const asked = {
    reviewDecision: "CHANGES_REQUESTED" as const,
    reviewers: [
      { login: "j", state: "CHANGES_REQUESTED" as const },
      { login: "k", state: "REQUESTED" as const },
    ],
  };
  assert.deepEqual(reviewsRow(asked), { tone: "fail", title: "Changes requested", trailing: "0 of 2 reviewers" });
  assert.equal(reviewsRow({ reviewDecision: "REVIEW_REQUIRED", reviewers: [] }).title, "Review required");
  assert.equal(conflictsRow({ ...base, mergeStateStatus: "DIRTY" }).title, "Conflicts with main");
  assert.equal(conflictsRow(base).title, "No conflicts with main");
});

test("the main button merges, waits, resolves conflicts or readies a draft", () => {
  assert.equal(primaryAction(base), "merge");
  assert.equal(primaryAction({ ...base, mergeStateStatus: "BLOCKED" }), "auto");
  assert.equal(primaryAction({ ...base, mergeStateStatus: "BLOCKED", autoMerge: { method: "squash" } }), "waiting");
  assert.equal(primaryAction({ ...base, mergeStateStatus: "DIRTY" }), "resolve");
  assert.equal(primaryAction({ ...base, isDraft: true, mergeStateStatus: "DIRTY" }), "ready");
  assert.equal(primaryAction({ ...base, state: "MERGED" }), null);
});

test("activity runs from opened through commits and dated comments to verdicts and checks", () => {
  const pr = {
    ...base,
    createdAt: "2026-11-01T00:00:00Z",
    commits: [{ oid: "abc1234567", headline: "first" }],
    comments: [
      { id: "c2", author: "j", body: "later", createdAt: "2026-11-03T00:00:00Z" },
      { id: "c1", author: "j", body: "early", createdAt: "2026-11-02T00:00:00Z" },
      { id: "draft", author: "v", body: "mine", createdAt: "2026-11-04T00:00:00Z", pending: true },
    ],
    reviewers: [
      { login: "marcos", state: "APPROVED" as const },
      { login: "k", state: "REQUESTED" as const },
    ],
  };
  const agentReview = { reviewedAt: Date.parse("2026-11-02T12:00:00Z"), summary: "ok", open: 2 };
  assert.deepEqual(
    pullRequestActivity(pr, { agentReview }).map((item) => item.key),
    ["opened", "commits", "c:c1", "angelo", "c:c2", "r:marcos", "checks"],
  );
  assert.deepEqual(
    pullRequestActivity(pr, { newest: true, filter: "reviews", agentReview }).map((item) => item.key),
    ["r:marcos", "angelo"],
  );
  assert.deepEqual(
    pullRequestActivity({ ...pr, checks: [] }, { filter: "checks" }).map((item) => item.key),
    [],
  );
});
