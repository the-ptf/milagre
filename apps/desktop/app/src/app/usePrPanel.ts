import { useEffect, useState } from "react";
import { useChanges } from "../components/changes/useChanges";
import { useDiffComments } from "../components/changes/useDiffComments";
import { useLocalChanges, usePullRequest } from "../components/changes/usePullRequest";
import { usePrReviewActions } from "../components/changes/usePrReviewActions";
import { chatKey } from "../lib/agent-runs";
import { bridgeForKey } from "../lib/computer-bridge";
import { prRange } from "../lib/pull-request-view";
import type { AgentSession, PullRequest, Worktree } from "../model";

type PrChoice = { chat: string; number: number };

/**
 * The open Chat's Changes panel and PR. The PR shown is one picked in the panel's menu or a row's chip, else the row's
 * latest open PR (as the phone opens on), else the branch's own. It is read while the panel shows it and while its Chat
 * is open, so the composer's Review pill counts open threads.
 */
export function usePrPanel({
  showGit,
  projectPath,
  selectedSession,
  selectedWorktree,
  chatView,
  branchPullRequests,
  sendPrToChat,
}: {
  showGit: boolean;
  projectPath: string | undefined;
  selectedSession: AgentSession | undefined;
  selectedWorktree: Worktree | undefined;
  chatView: boolean;
  branchPullRequests: Record<string, PullRequest | null>;
  sendPrToChat: (text: string) => void;
}) {
  const branchPr = showGit && selectedWorktree ? (branchPullRequests[selectedWorktree.path] ?? null) : null;
  const prChatKey = projectPath !== undefined && selectedSession ? chatKey(projectPath, selectedSession.id) : null;
  const [prWanted, setPrWanted] = useState(false);
  const [prPick, setPrPick] = useState<PrChoice | null>(null);
  const [rowPr, setRowPr] = useState<PrChoice | null>(null);
  const prNumber = prPick && prPick.chat === prChatKey ? prPick.number : rowPr && rowPr.chat === prChatKey ? rowPr.number : branchPr?.number;
  const prReview = usePullRequest({
    cwd: selectedWorktree?.path,
    number: prNumber,
    active: prWanted || (chatView && Boolean(selectedSession && selectedWorktree && prNumber)),
    bridge: bridgeForKey(prChatKey),
  });
  const changes = useChanges({
    cwd: selectedWorktree?.path,
    base: selectedWorktree?.base,
    chatId: prChatKey,
    available: chatView && showGit && Boolean(selectedSession && selectedWorktree),
    pullRequest: prNumber ? { number: prNumber, range: prRange(prReview.pr) } : undefined,
  });
  const prShown = changes.open && changes.mode === "pr";
  const localChanges = useLocalChanges({ cwd: selectedWorktree?.path, active: prShown, bridge: bridgeForKey(prChatKey) });
  useEffect(() => setPrWanted(prShown), [prShown]);
  const diffComments = useDiffComments(projectPath !== undefined && selectedSession ? chatKey(projectPath, selectedSession.id) : null, changes);
  const { diffReview: prDiffReview, actions: prPanelActions } = usePrReviewActions({ review: prReview, changes, send: sendPrToChat });
  return { branchPr, prChatKey, setPrPick, setRowPr, prNumber, prReview, changes, prShown, localChanges, diffComments, prDiffReview, prPanelActions };
}
