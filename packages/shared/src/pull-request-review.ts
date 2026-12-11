import { quoteMarkdown } from "./prompt-parts.mjs";

export type PullRequestState = "OPEN" | "MERGED" | "CLOSED";
export type MergeMethod = "squash" | "merge" | "rebase";
export type ReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";

export type PullRequestCheck = {
  name: string;
  /** The GitHub Actions workflow the job belongs to, when it is one. */
  workflow?: string;
  outcome: "pass" | "fail" | "running" | "skipped" | "neutral";
  url?: string;
};

export type PullRequestReviewer = {
  login: string;
  /** REQUESTED: asked to review, nothing yet. */
  state: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "REQUESTED" | "DISMISSED";
  /** The verdict came before the latest push. */
  stale?: boolean;
  /** A requested team; login is its org/slug and it has no avatar. */
  team?: true;
};

export type PullRequestFile = {
  path: string;
  additions: number;
  deletions: number;
  status: "added" | "deleted" | "modified" | "renamed";
};

export type PullRequestComment = {
  id: string;
  author: string;
  body: string;
  createdAt: string;
  /** Part of the viewer's pending review: only they see it until the review is submitted. */
  pending?: boolean;
};

export type PullRequestThread = {
  id: string;
  path: string;
  /** The line in the new file (RIGHT) or the old one (LEFT); null when the thread is outdated past any line. */
  line: number | null;
  side: "LEFT" | "RIGHT";
  resolved: boolean;
  outdated: boolean;
  comments: PullRequestComment[];
};

export type PullRequestDetail = {
  number: number;
  url: string;
  title: string;
  body: string;
  state: PullRequestState;
  isDraft: boolean;
  author: string;
  createdAt: string;
  updatedAt: string;
  baseRefName: string;
  headRefName: string;
  headRefOid: string;
  baseRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  /** GitHub's merge box state: CLEAN, BLOCKED, BEHIND, DIRTY (conflicts), UNSTABLE, DRAFT, UNKNOWN. */
  mergeStateStatus: string;
  reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  autoMerge: { method: MergeMethod } | null;
  viewerCanMergeAsAdmin: boolean;
  viewerIsAuthor: boolean;
  checks: PullRequestCheck[];
  reviewers: PullRequestReviewer[];
  labels: { name: string; color: string }[];
  commits: { oid: string; headline: string }[];
  files: PullRequestFile[];
  /** Review threads on lines; pending ones hold the viewer's draft comments. */
  threads: PullRequestThread[];
  /** Comments on the PR itself, not on a line. */
  comments: PullRequestComment[];
  /** The viewer's draft review: its id and how many comments it holds, null when there is none. */
  pendingReview: { id: string; count: number } | null;
  /** Commits on the Chat's folder that an open PR doesn't have yet; absent when none (or from a Mac that predates it). */
  localCommits?: number;
};

/** `held`: the computer's last read of this PR, sent at once while it reads GitHub again; ask with `fresh: true` for that read. */
/** `account` stands for the GitHub sign-in the detail was read with (null when signed out), so a copy kept under another is dropped. */
export type PullRequestDetailResult = { ok: true; pr: PullRequestDetail; held?: boolean; account?: string | null } | { ok: false; message: string };

/** A write to GitHub; `message` says why it failed (signed out of gh, no permission, merge blocked). */
export type PullRequestWriteResult = { ok: true } | { ok: false; message: string };

export type PullRequestRef = { cwd: string; number: number };

export type MergeStatus = {
  tone: "ready" | "blocked" | "pending" | "merged" | "closed" | "draft";
  title: string;
  detail: string;
};

/** A label of the PR's repository; `color` is GitHub's hex without the #. */
export type RepoLabel = { name: string; color: string; description: string };

export type RepoLabelsResult = { ok: true; labels: RepoLabel[] } | { ok: false; message: string };

export type ReviewerCandidatesResult = { ok: true; logins: string[] } | { ok: false; message: string };

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** "23 passed · 3 skipped", failures and running checks first; empty when the PR has none. */
export function checksSummary(checks: PullRequestCheck[]): string {
  const count = (...outcomes: PullRequestCheck["outcome"][]) => checks.filter((check) => outcomes.includes(check.outcome)).length;
  return [
    count("fail") && `${count("fail")} failing`,
    count("running") && `${count("running")} running`,
    count("pass", "neutral") && `${count("pass", "neutral")} passed`,
    count("skipped") && `${count("skipped")} skipped`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/**
 * Counts for the split bar and the words beside it: failures first ("2 of 25 failing", "· 3 running" while some still run, so
 * the bar's running segment is named), then running ("13 of 18 done"),
 * then "27 passed · 6 skipped". Neutral checks pass.
 */
export function checksProgress(checks: PullRequestCheck[]): {
  passed: number;
  failed: number;
  running: number;
  skipped: number;
  total: number;
  label: string;
  tone: "pass" | "fail" | "running" | "none";
} {
  const count = (...outcomes: PullRequestCheck["outcome"][]) => checks.filter((check) => outcomes.includes(check.outcome)).length;
  const counts = { passed: count("pass", "neutral"), failed: count("fail"), running: count("running"), skipped: count("skipped"), total: checks.length };
  if (!counts.total) return { ...counts, label: "", tone: "none" };
  if (counts.failed)
    return { ...counts, label: `${counts.failed} of ${counts.total} failing${counts.running ? ` · ${counts.running} running` : ""}`, tone: "fail" };
  if (counts.running) return { ...counts, label: `${counts.total - counts.running} of ${counts.total} done`, tone: "running" };
  return { ...counts, label: checksSummary(checks), tone: "pass" };
}

export function openThreads(pr: PullRequestDetail): PullRequestThread[] {
  return pr.threads.filter((thread) => !thread.resolved && thread.comments.some((comment) => !comment.pending));
}

export function threadFixMessage(pr: Pick<PullRequestDetail, "number">, thread: PullRequestThread): string {
  const where = thread.line ? `${thread.path}:${thread.line}` : thread.path;
  const comments = thread.comments.filter((comment) => !comment.pending).map((comment) => `${comment.author} wrote:\n${quoteMarkdown(comment.body)}`);
  return `Address this review thread on PR #${pr.number}, at ${where}:\n\n${comments.join("\n\n")}\n\nMake the change, push it, and tell me what you did so I can reply and resolve the thread.`;
}

/** Whether "Merge" merges now; otherwise the client offers auto-merge (or, for an admin, merging anyway). */
export function canMergeNow(pr: PullRequestDetail): boolean {
  return pr.state === "OPEN" && !pr.isDraft && ["CLEAN", "UNSTABLE", "HAS_HOOKS"].includes(pr.mergeStateStatus);
}

export function mergeStatus(pr: PullRequestDetail): MergeStatus {
  if (pr.state === "MERGED") return { tone: "merged", title: "Merged", detail: `Merged into ${pr.baseRefName}` };
  if (pr.state === "CLOSED") return { tone: "closed", title: "Closed", detail: "Closed without merging" };
  if (pr.isDraft) return { tone: "draft", title: "Draft", detail: "Mark it ready for review before merging" };
  const failing = pr.checks.filter((check) => check.outcome === "fail").length;
  const approvals = pr.reviewers.filter((reviewer) => reviewer.state === "APPROVED" && !reviewer.stale).length;
  if (pr.mergeStateStatus === "DIRTY") return { tone: "blocked", title: "Conflicts", detail: `This branch conflicts with ${pr.baseRefName}` };
  if (failing) return { tone: "blocked", title: "Checks failing", detail: `${plural(failing, "check")} failed of ${pr.checks.length}` };
  if (pr.reviewDecision === "CHANGES_REQUESTED") {
    const who = pr.reviewers.find((reviewer) => reviewer.state === "CHANGES_REQUESTED")?.login;
    return { tone: "blocked", title: "Changes requested", detail: who ? `${who} asked for changes` : "A reviewer asked for changes" };
  }
  if (pr.mergeStateStatus === "BEHIND") return { tone: "blocked", title: "Behind", detail: `Update the branch with ${pr.baseRefName} to merge` };
  if (pr.checks.some((check) => check.outcome === "running")) return { tone: "pending", title: "Checks running", detail: checksSummary(pr.checks) };
  if (canMergeNow(pr)) {
    const parts = [pr.checks.length ? "Checks passed" : "", approvals ? plural(approvals, "approval") : "", "no conflicts"].filter(Boolean);
    return { tone: "ready", title: "Ready to merge", detail: parts.join(" · ") };
  }
  if (pr.reviewDecision === "REVIEW_REQUIRED") return { tone: "pending", title: "Waiting for review", detail: "A review is required before merging" };
  if (pr.mergeStateStatus === "BLOCKED") return { tone: "blocked", title: "Blocked", detail: "A branch rule blocks merging" };
  return { tone: "pending", title: "Checking", detail: "GitHub is checking if it can merge" };
}

/** "2 files · 1 commit": the Worktree's work an open PR doesn't have yet; empty when there is none. */
export function notInPrLabel(files: number, commits: number) {
  return [countOf(files, "file"), countOf(commits, "commit")].filter(Boolean).join(" · ");
}

const countOf = (count: number, one: string) => (count > 0 ? `${count} ${one}${count === 1 ? "" : "s"}` : "");

export type StatusRow = { tone: "pass" | "fail" | "running" | "none"; title: string; trailing: string };

/** The status card's Checks row: "2 checks failed", "Checks running", "Checks passed", with "15 of 20" done beside it. */
export function checksRow(checks: PullRequestCheck[]): StatusRow {
  const progress = checksProgress(checks);
  const trailing = progress.total ? `${progress.total - progress.running} of ${progress.total}` : "";
  if (progress.tone === "fail") return { tone: "fail", title: `${plural(progress.failed, "check")} failed`, trailing };
  if (progress.tone === "running") return { tone: "running", title: "Checks running", trailing };
  if (progress.tone === "pass") return { tone: "pass", title: "Checks passed", trailing };
  return { tone: "none", title: "No checks", trailing };
}

/** The Reviews row: what the reviews add up to, and how many of the people asked approved. */
export function reviewsRow(pr: Pick<PullRequestDetail, "reviewDecision" | "reviewers">): StatusRow {
  const people = pr.reviewers.filter((reviewer) => !reviewer.team);
  const approvers = people.filter((reviewer) => reviewer.state === "APPROVED" && !reviewer.stale).map((reviewer) => reviewer.login);
  const trailing = people.length ? `${approvers.length} of ${plural(people.length, "reviewer")}` : "";
  const by = approvers.length > 1 ? `${approvers[0]} and ${approvers.length - 1} more` : approvers[0];
  if (pr.reviewDecision === "CHANGES_REQUESTED") return { tone: "fail", title: "Changes requested", trailing };
  if (by) return { tone: "pass", title: `Approved by ${by}`, trailing };
  if (pr.reviewDecision === "APPROVED") return { tone: "pass", title: "Approved", trailing };
  if (pr.reviewDecision === "REVIEW_REQUIRED") return { tone: "running", title: "Review required", trailing };
  return { tone: "none", title: people.length ? "Waiting for reviews" : "No reviews yet", trailing };
}

/** The Conflicts row of an open PR. */
export function conflictsRow(pr: Pick<PullRequestDetail, "mergeStateStatus" | "baseRefName">): StatusRow {
  if (pr.mergeStateStatus === "DIRTY") return { tone: "fail", title: `Conflicts with ${pr.baseRefName}`, trailing: "" };
  if (pr.mergeStateStatus === "UNKNOWN") return { tone: "running", title: `Checking for conflicts with ${pr.baseRefName}`, trailing: "" };
  return { tone: "pass", title: `No conflicts with ${pr.baseRefName}`, trailing: "" };
}

/**
 * The status card's main button. `merge` merges now with the picked method; `auto` turns on merge when ready while checks
 * or reviews hold it; `waiting` is auto-merge already on; `resolve` the branch conflicts; `ready` a draft.
 */
export type PrPrimaryAction = "merge" | "auto" | "waiting" | "resolve" | "ready";

export function primaryAction(pr: PullRequestDetail): PrPrimaryAction | null {
  if (pr.state !== "OPEN") return null;
  if (pr.isDraft) return "ready";
  if (pr.mergeStateStatus === "DIRTY") return "resolve";
  if (canMergeNow(pr)) return "merge";
  return pr.autoMerge ? "waiting" : "auto";
}

export const resolveConflictsMessage = (pr: Pick<PullRequestDetail, "number" | "baseRefName" | "headRefName">) =>
  `Resolve the merge conflicts in PR #${pr.number}: merge ${pr.baseRefName} into ${pr.headRefName}, fix the conflicts, run the checks and push.`;

export type ActivityFilter = "all" | "comments" | "reviews" | "commits" | "checks";
export const ACTIVITY_FILTERS: { value: ActivityFilter; label: string }[] = [
  { value: "all", label: "All activity" },
  { value: "comments", label: "Comments" },
  { value: "reviews", label: "Reviews" },
  { value: "commits", label: "Commits" },
  { value: "checks", label: "Checks" },
];

/** Angelo's latest review of the PR, as the Activity tab shows it. */
export type AgentReviewEntry = { reviewedAt: number; summary: string; open: number };

export type PullRequestActivity =
  | { kind: "opened"; key: string; at: string; author: string }
  | { kind: "comment"; key: string; at: string; comment: PullRequestComment }
  | { kind: "thread"; key: string; at: string; thread: PullRequestThread }
  | { kind: "agent-review"; key: string; at: string; review: AgentReviewEntry }
  | { kind: "review"; key: string; at: null; reviewer: PullRequestReviewer }
  | { kind: "commits"; key: string; at: null; commits: PullRequestDetail["commits"] }
  | { kind: "checks"; key: string; at: null; row: StatusRow };

const GROUP: Record<PullRequestActivity["kind"], ActivityFilter> = {
  opened: "all",
  comment: "comments",
  thread: "comments",
  "agent-review": "reviews",
  review: "reviews",
  commits: "commits",
  checks: "checks",
};

/**
 * What happened on the PR, oldest first unless `newest`. Comments, line threads and Angelo's review carry their time;
 * GitHub's list of commits, reviewers' verdicts and the head commit's checks come without one, so the commits sit right
 * after the PR opened and the verdicts and checks at the newest end. Drafts of the viewer's pending review stay out.
 */
export function pullRequestActivity(
  pr: PullRequestDetail,
  options: { filter?: ActivityFilter; newest?: boolean; agentReview?: AgentReviewEntry | null } = {},
): PullRequestActivity[] {
  const dated: Extract<PullRequestActivity, { at: string }>[] = [
    ...pr.comments
      .filter((comment) => !comment.pending)
      .map((comment) => ({ kind: "comment" as const, key: `c:${comment.id}`, at: comment.createdAt, comment })),
    ...pr.threads
      .filter((thread) => thread.comments.some((comment) => !comment.pending))
      .map((thread) => ({ kind: "thread" as const, key: `t:${thread.id}`, at: thread.comments[0]?.createdAt ?? "", thread })),
    ...(options.agentReview
      ? [{ kind: "agent-review" as const, key: "angelo", at: new Date(options.agentReview.reviewedAt).toISOString(), review: options.agentReview }]
      : []),
  ];
  const time = (at: string) => Date.parse(at) || 0;
  dated.sort((a, b) => time(a.at) - time(b.at));
  const verdicts = pr.reviewers
    .filter((reviewer) => reviewer.state !== "REQUESTED")
    .map((reviewer) => ({ kind: "review" as const, key: `r:${reviewer.login}`, at: null, reviewer }));
  const row = checksRow(pr.checks);
  const items: PullRequestActivity[] = [
    ...(pr.createdAt ? [{ kind: "opened" as const, key: "opened", at: pr.createdAt, author: pr.author }] : []),
    ...(pr.commits.length ? [{ kind: "commits" as const, key: "commits", at: null, commits: pr.commits }] : []),
    ...dated,
    ...verdicts,
    ...(row.tone === "none" ? [] : [{ kind: "checks" as const, key: "checks", at: null, row }]),
  ];
  const filter = options.filter ?? "all";
  const shown = filter === "all" ? items : items.filter((item) => GROUP[item.kind] === filter);
  return options.newest ? shown.toReversed() : shown;
}
