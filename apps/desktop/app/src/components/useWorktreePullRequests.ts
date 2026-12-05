import { preferenceStorage as localStorage } from "../lib/preference-storage.ts";
import { useEffect, useMemo, useState } from "react";
import type { CoordinatorState, PullRequest } from "../model";
import { pullRequestRefs, type PullRequestRef } from "../lib/chat-pull-requests";
import { type PullRequestBlocker, updateBlockerDismissals } from "@milagre/shared/pr-blockers";
import { bridgeForKey } from "../lib/computer-bridge";
import { withChatPullRequests, withPullRequests } from "../lib/pull-request-answers";

const DISMISSED_BLOCKERS = "milagre.dismissed-conflict-actions";

const NO_PRS: Record<string, PullRequest | null> = {};
const NO_CHAT_PRS: Record<string, Record<PullRequestRef, PullRequest | null>> = {};
const POLL_MS = 30_000;
const FOCUS_GAP_MS = 5000;

export function pollWhileActive(refresh: () => void, lastRefresh: () => number): () => void {
  const active = () => document.visibilityState === "visible" && document.hasFocus();
  let interval: number | undefined;
  const stop = () => {
    window.clearInterval(interval);
    interval = undefined;
  };
  const resume = () => {
    if (!active()) return;
    if (Date.now() - lastRefresh() >= FOCUS_GAP_MS) refresh();
    interval ??= window.setInterval(refresh, POLL_MS);
  };
  const pause = () => {
    if (!active()) stop();
  };
  const onVisibility = () => (active() ? resume() : stop());
  if (active()) interval = window.setInterval(refresh, POLL_MS);
  window.addEventListener("focus", resume);
  window.addEventListener("blur", pause);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    stop();
    window.removeEventListener("focus", resume);
    window.removeEventListener("blur", pause);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

const lastPullRequests = new Map<string, Record<string, PullRequest | null>>();
const lastChatPullRequests = new Map<string, Record<string, Record<PullRequestRef, PullRequest | null>>>();

type BranchSnapshot = { projectPath: string; prs: Record<string, PullRequest | null> };
type ChatSnapshot = { projectPath: string; prs: Record<string, Record<PullRequestRef, PullRequest | null>> };
function withBranchAnswers(current: BranchSnapshot, projectPath: string, found: Record<string, PullRequest | null>): BranchSnapshot {
  const held = current.projectPath === projectPath ? current.prs : (lastPullRequests.get(projectPath) ?? {});
  const prs = withPullRequests(held, found);
  lastPullRequests.set(projectPath, prs);
  return current.projectPath === projectPath && prs === current.prs ? current : { projectPath, prs };
}
function withChatAnswers(current: ChatSnapshot, projectPath: string, found: Record<string, Record<PullRequestRef, PullRequest | null>>): ChatSnapshot {
  const held = current.projectPath === projectPath ? current.prs : (lastChatPullRequests.get(projectPath) ?? {});
  const prs = withChatPullRequests(held, found);
  lastChatPullRequests.set(projectPath, prs);
  return current.projectPath === projectPath && prs === current.prs ? current : { projectPath, prs };
}

export function useWorktreePullRequests(projectPath: string, state: CoordinatorState | null) {
  const [dismissedBlockers, setDismissedBlockers] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(DISMISSED_BLOCKERS) ?? "[]");
      return Array.isArray(saved) ? saved.filter((url): url is string => typeof url === "string") : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(DISMISSED_BLOCKERS, JSON.stringify(dismissedBlockers));
    } catch {}
  }, [dismissedBlockers]);
  const dismissBlockerAction = (pr: PullRequest, blocker: PullRequestBlocker) =>
    setDismissedBlockers((current) => updateBlockerDismissals(current, pr, blocker));
  const [snapshot, setSnapshot] = useState<BranchSnapshot>({ projectPath: "", prs: {} });
  const pathsKey = JSON.stringify(
    [
      ...new Set(
        Object.values(state?.sessions ?? {}).every((session) => session.summary)
          ? Object.values(state?.sessions ?? {}).flatMap((session) => {
              const worktree = !session.archived && session.summary!.count > 0 ? state!.worktrees[session.worktree_id] : undefined;
              return worktree ? [worktree.path] : [];
            })
          : (state?.messages.flatMap((message) => {
              const session = state.sessions[message.session_id];
              const worktree = session && !session.archived ? state.worktrees[session.worktree_id] : undefined;
              return worktree ? [worktree.path] : [];
            }) ?? []),
      ),
    ].sort(),
  );

  const chatRefs = useMemo(() => {
    const byPath: Record<string, PullRequestRef[]> = {};
    for (const session of Object.values(state?.sessions ?? {})) {
      const worktree = !session.archived ? state?.worktrees[session.worktree_id] : undefined;
      if (!worktree) continue;
      const refs = session.summary
        ? (session.summary.pullRequests ?? [])
        : pullRequestRefs(state!.messages.filter((message) => message.session_id === session.id));
      if (refs.length) byPath[worktree.path] = [...new Set([...(byPath[worktree.path] ?? []), ...refs])];
    }
    return byPath;
    // oxlint-disable-next-line react/preserve-manual-memoization -- the callback reads state?.sessions, state?.worktrees and state!.messages, all listed; the compiler infers the whole state object from the non-null assertion
  }, [state?.messages, state?.sessions, state?.worktrees]);
  const chatRefsKey = JSON.stringify(Object.entries(chatRefs).sort(([a], [b]) => a.localeCompare(b)));
  const [chatSnapshot, setChatSnapshot] = useState<ChatSnapshot>({ projectPath: "", prs: {} });

  useEffect(() => {
    if (!projectPath) return;
    const bridge = bridgeForKey(projectPath);
    let disposed = false;
    let lastRead = 0;
    let reading = false;
    let again = false;
    const read = async () => {
      lastRead = Date.now();
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      try {
        const found = await bridge.readPullRequestSnapshot(projectPath);
        if (disposed || !found) return;
        const chatPrs = Object.values(found.chats).flatMap((byRef) => Object.values(byRef));
        setDismissedBlockers((current) => [...Object.values(found.worktrees), ...chatPrs].reduce((next, pr) => updateBlockerDismissals(next, pr), current));
        setSnapshot((current) => withBranchAnswers(current, projectPath, found.worktrees));
        setChatSnapshot((current) => withChatAnswers(current, projectPath, found.chats));
      } catch {
      } finally {
        reading = false;
        if (again && !disposed) {
          again = false;
          void read();
        }
      }
    };
    void read();
    const stopPolling = pollWhileActive(
      () => void read(),
      () => lastRead,
    );
    const unsubscribe = bridge.onPullRequestsChanged((change) => {
      if (change.projectPath === projectPath) void read();
    });
    return () => {
      disposed = true;
      stopPolling();
      unsubscribe();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a Worktree or Chat PR new to the Project is read again: the host polls only what it was asked for
  }, [projectPath, pathsKey, chatRefsKey]);

  return {
    pullRequests: snapshot.projectPath === projectPath ? snapshot.prs : (lastPullRequests.get(projectPath) ?? NO_PRS),
    chatPullRequests: chatSnapshot.projectPath === projectPath ? chatSnapshot.prs : (lastChatPullRequests.get(projectPath) ?? NO_CHAT_PRS),
    dismissedBlockers,
    dismissBlockerAction,
  };
}
