import type { PullRequest, PullRequestBlocker } from "./model.ts";
import { PR_ACTIONS } from "./pr-action.mjs";

type BlockerStatus = {
  number?: number;
  url: string;
  state: string;
  hasConflicts?: boolean;
  conflictStatusKnown?: boolean;
  isBehind?: boolean;
  changesRequested?: boolean;
  checks?: "running" | "failed" | "passed";
};

export type { PullRequestBlocker } from "./model.ts";

const ORDER: PullRequestBlocker[] = ["conflicts", "changes-requested", "checks-failed", "behind"];

export const BLOCKERS: Record<PullRequestBlocker, { short: string; long: string; action: string; tone: "red" | "orange" }> = {
  conflicts: { short: "Conflicts", long: "Merge conflicts", action: PR_ACTIONS.conflicts.label, tone: "red" },
  "changes-requested": { short: "Needs changes", long: "Changes requested", action: PR_ACTIONS["changes-requested"].label, tone: "red" },
  "checks-failed": { short: "CI failed", long: "CI checks failed", action: PR_ACTIONS["checks-failed"].label, tone: "red" },
  behind: { short: "Out of date", long: "Out of date with the base branch", action: PR_ACTIONS.behind.label, tone: "orange" },
};

function blocks(pr: BlockerStatus, blocker: PullRequestBlocker) {
  if (pr.state !== "OPEN") return false;
  if (blocker === "conflicts") return Boolean(pr.hasConflicts);
  if (blocker === "behind") return Boolean(pr.isBehind);
  if (blocker === "checks-failed") return pr.checks === "failed";
  return Boolean(pr.changesRequested);
}

function clears(pr: BlockerStatus, blocker: PullRequestBlocker) {
  if (pr.state !== "OPEN") return true;
  if (blocks(pr, blocker)) return false;
  return blocker === "changes-requested" || blocker === "checks-failed" || pr.conflictStatusKnown !== false;
}

export function pullRequestBlockers(pr: BlockerStatus | null | undefined): PullRequestBlocker[] {
  return pr ? ORDER.filter((blocker) => blocks(pr, blocker)) : [];
}

export function pullRequestPresentation(pr: BlockerStatus & { readyToMerge?: boolean; isDraft?: boolean }) {
  const blocker = pullRequestBlockers(pr)[0];
  const merged = pr.state === "MERGED";
  const closed = pr.state === "CLOSED";
  const open = !merged && !closed;
  const draft = open && !blocker && !!pr.isDraft;
  const ready = open && !blocker && !draft && !!pr.readyToMerge;
  const checking = open && !blocker && !draft && !ready && pr.checks === "running";
  const tone = merged ? "purple" : closed || draft ? "ink3" : blocker ? BLOCKERS[blocker].tone : checking ? "orange" : "green";
  const icon = merged ? "merged" : closed ? "closed" : draft ? "draft" : ready ? "ready" : checking ? "checking" : "open";
  const label = merged ? "Merged" : closed ? "Closed" : blocker ? BLOCKERS[blocker].short : draft ? "Draft" : ready ? "Ready" : checking ? "CI running" : "";
  const description = merged
    ? `Merged pull request #${pr.number ?? ""}`
    : closed
      ? `Closed pull request #${pr.number ?? ""}`
      : blocker
        ? `${BLOCKERS[blocker].long} · Pull request #${pr.number ?? ""}`
        : draft
          ? `Draft pull request #${pr.number ?? ""}`
          : ready
            ? `Ready to merge · Pull request #${pr.number ?? ""}`
            : checking
              ? `CI checks running · Pull request #${pr.number ?? ""}`
              : `Open pull request #${pr.number ?? ""}`;
  const spoken = `${merged ? "merged " : closed ? "closed " : draft ? "draft " : ""}pull request #${pr.number ?? ""}${
    blocker ? `, ${BLOCKERS[blocker].short.toLowerCase()}` : ready ? ", ready to merge" : checking ? ", CI running" : ""
  }`;
  return { blocker, merged, closed, draft, ready, checking, tone, icon, label, description, spoken } as const;
}

export type PullRequestTone = ReturnType<typeof pullRequestPresentation>["tone"];
export const PR_TONE = {
  ink3: { icon: "ink3", label: "ink3" },
  green: { icon: "green", label: "greenInk" },
  orange: { icon: "orange", label: "orangeInk" },
  red: { icon: "red", label: "redInk" },
  purple: { icon: "purple", label: "purpleInk" },
} as const satisfies Record<PullRequestTone, { icon: string; label: string }>;

export function pullRequestStatePill(pr: { state: string; isDraft?: boolean }) {
  if (pr.state === "MERGED") return { label: "Merged", fill: "purpleTint", ink: "purpleInk" } as const;
  if (pr.state === "CLOSED") return { label: "Closed", fill: "redTint", ink: "redInk" } as const;
  return pr.isDraft ? ({ label: "Draft", fill: "hover", ink: "ink2" } as const) : null;
}

export type BoardPullRequestMark = {
  icon: "merged" | "closed" | "draft" | "failed" | "checking" | "passed" | "open";
  tone: PullRequestTone;
  label: string;
};

/** The board card's mark for a task's PRs: the one its sidebar row lists first, by state and CI. */
export function boardPullRequestMark(prs: PullRequest[]): BoardPullRequestMark | null {
  const pr = rowPullRequests(prs)[0];
  if (!pr) return null;
  const name = `Pull request #${pr.number}`;
  if (pr.state === "MERGED") return { icon: "merged", tone: "purple", label: `${name} merged` };
  if (pr.state === "CLOSED") return { icon: "closed", tone: "ink3", label: `${name} closed without merging` };
  if (pr.isDraft) return { icon: "draft", tone: "ink3", label: `Draft pull request #${pr.number}` };
  if (pr.checks === "failed") return { icon: "failed", tone: "red", label: `${name} open, CI failed` };
  if (pr.checks === "running") return { icon: "checking", tone: "orange", label: `${name} open, checks running` };
  if (pr.checks === "passed") return { icon: "passed", tone: "green", label: `${name} open, checks passed` };
  return { icon: "open", tone: "green", label: `${name} open` };
}

/** A task's PR as the Orchestrator's rows act on it: its first in row order, and whether it can merge now. */
export type BoardMergeTarget = { cwd: string; number: number; url: string; ready: boolean };

/** Open, not a draft, GitHub says it can merge, and nothing blocking it. */
export function pullRequestReady(pr: PullRequest): boolean {
  return pr.state === "OPEN" && !pr.isDraft && pr.readyToMerge && !pullRequestBlockers(pr).length;
}

export function boardMergeTarget(prs: PullRequest[], cwd: string | undefined): BoardMergeTarget | null {
  const pr = rowPullRequests(prs)[0];
  if (!pr || !cwd || pr.state !== "OPEN") return null;
  return { cwd, number: pr.number, url: pr.url, ready: pullRequestReady(pr) };
}

/** Blocked PRs first, then other open PRs, then merged ones, then closed ones; retain creation order within each group. */
export function rowPullRequests(prs: PullRequest[]): PullRequest[] {
  const rank = (pr: PullRequest) => (pr.state === "CLOSED" ? 3 : pr.state === "MERGED" ? 2 : pullRequestBlockers(pr).length ? 0 : 1);
  return prs
    .map((pr, index) => ({ pr, index }))
    .sort((a, b) => rank(a.pr) - rank(b.pr) || a.index - b.index)
    .map(({ pr }) => pr);
}

/** The first blocker among the PRs the Chat's row shows, in the row's order, that the agent isn't already fixing. */
export function pullRequestAction(prs: PullRequest[], dismissed: string[] = []): { pr: PullRequest; blocker: PullRequestBlocker } | null {
  for (const pr of rowPullRequests(prs)) {
    const blocker = pullRequestBlockers(pr).find((candidate) => !isBlockerDismissed(dismissed, candidate, pr));
    if (blocker) return { pr, blocker };
  }
  return null;
}

const key = (blocker: PullRequestBlocker, url: string) => (blocker === "conflicts" ? url : `${blocker}:${url}`);

export function isBlockerDismissed(dismissed: string[], blocker: PullRequestBlocker, pr: BlockerStatus) {
  return dismissed.includes(key(blocker, pr.url));
}

export function updateBlockerDismissals(dismissed: string[], pr: BlockerStatus | null, clicked?: PullRequestBlocker): string[] {
  if (!pr) return dismissed;
  if (clicked) {
    const entry = key(clicked, pr.url);
    return blocks(pr, clicked) && !dismissed.includes(entry) ? [...dismissed, entry] : dismissed;
  }
  const cleared = ORDER.filter((blocker) => clears(pr, blocker)).map((blocker) => key(blocker, pr.url));
  return cleared.some((entry) => dismissed.includes(entry)) ? dismissed.filter((entry) => !cleared.includes(entry)) : dismissed;
}
