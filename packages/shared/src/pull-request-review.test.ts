import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checksProgress,
  checksSummary,
  mergeStatus,
  notInPrLabel,
  openThreads,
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
