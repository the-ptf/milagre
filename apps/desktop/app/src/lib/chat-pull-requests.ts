import { ownsWorktree } from "@milagre/shared/chats";
import type { PullRequest } from "../model";

export { pullRequestRefs, pullRequestRefsCache, chatPullRequests, ownsWorktree, type PullRequestRef } from "@milagre/shared/chats";
export { rowPullRequests } from "@milagre/shared/pr-blockers";

/** The Worktree branch's PR for chatPullRequests: only a Chat that owns its Worktree gets it (#876). */
export function ownBranchPullRequest(
  state: Parameters<typeof ownsWorktree>[0],
  sessionId: number,
  projectPath: string | undefined,
  pr: PullRequest | null | undefined,
): PullRequest | undefined {
  return pr && ownsWorktree(state, sessionId, projectPath) ? pr : undefined;
}

/** When nothing blocks the Chat's open PR and it can merge, its pill reads "Merge #N" and opens the PR panel, where it merges. */
export function mergePill(pr: Pick<PullRequest, "state" | "readyToMerge" | "number"> | null | undefined, panelShown: boolean, onOpen: () => void) {
  if (pr?.state !== "OPEN" || !pr.readyToMerge || panelShown) return undefined;
  return { label: `Merge #${pr.number}`, tone: "green" as const, onRun: onOpen };
}
