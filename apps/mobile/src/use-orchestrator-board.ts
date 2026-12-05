import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { answerReceipts, applyAnswerReceipts } from "@milagre/shared/subchat-states";
import { chatPullRequests, ownsWorktree } from "@milagre/shared/chats";
import { pullRequestState, type OrchestratorTask } from "@milagre/shared/orchestrator";
import { boardMergeTarget, boardPullRequestMark, type BoardMergeTarget } from "@milagre/shared/pr-blockers";
import { allComputers, useComputerViews } from "./all-computers";
import { retentionOf, useDoneRetention } from "./done-retention";
import { taskHost } from "./orchestrator-actions";
import type { ProjectCopy } from "./all-computers-store";
import { boardItem, boardCounts, type BoardItem, type TaskChat } from "./orchestrator-board";
import { keepEqualEntries } from "./keep-equal";
import { useListSnapshot, useSession } from "./session";
import { useComputerChatPullRequests, type ComputerPullRequestTargets } from "./use-chat-pull-requests";

type Joined = { task: OrchestratorTask; chat?: TaskChat; prPath?: string; prRefs: string[]; owned?: boolean };

function join(task: OrchestratorTask, copy: ProjectCopy | undefined): Joined {
  if (!copy || task.sessionId === null) return { task, prRefs: [] };
  const chat = copy.project.state.sessions[task.sessionId];
  if (!chat) return { task, prRefs: [] };
  const run = copy.runs.runs[`${copy.project.path}#${chat.id}`];
  const messages = copy.project.state.messages?.filter((message) => message.session_id === chat.id) ?? [];
  return {
    task,
    chat: { chat, run, messages },
    prPath: copy.project.state.worktrees[chat.worktree_id]?.path,
    prRefs: chat.summary?.pullRequests ?? copy.project.pullRequestRefs?.[chat.id] ?? [],
    owned: ownsWorktree(copy.project.state, chat.id, copy.project.path),
  };
}

function useNow(every: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

/** The Orchestrator's tasks joined to their Chats, runs and PRs, as board cards. `homeHostId` is the computer the
 * Orchestrator runs on, which may not be the open Chat's. */
const mergeTargetOn = (hostId: string | null | undefined, target: BoardMergeTarget | null) => (hostId && target ? { ...target, hostId } : null);

export function useOrchestratorBoard(tasks: readonly OrchestratorTask[], homeHostId: string | null) {
  const answers = useSyncExternalStore(answerReceipts.subscribe, answerReceipts.snapshot);
  const session = useSession();
  const snapshot = useListSnapshot();
  const views = useComputerViews();
  const sessionHost = session.client?.url;
  const home = homeHostId ?? sessionHost;
  const { cachedProject } = session;
  const now = useNow(30000);
  const joined = useMemo(
    () =>
      tasks.map((task) => {
        const path = task.projectPath;
        const at = taskHost(task, home, views);
        const view = views.find((entry) => entry.hostId === at);
        const open = at === sessionHost;
        const copy =
          !path || !at ? undefined : open && snapshot?.project.path === path ? snapshot : (view?.copies.get(path) ?? (open ? cachedProject(path) : undefined));
        return { ...join(task, copy), at };
      }),
    [tasks, snapshot, views, home, sessionHost, cachedProject],
  );
  useEffect(() => {
    for (const entry of joined)
      if (entry.chat && entry.at) answerReceipts.reconcile(JSON.stringify([entry.at, `${entry.task.projectPath}#${entry.task.sessionId}`]), entry.chat.run);
  }, [joined]);
  const missing = joined
    .filter((entry) => entry.task.state === "started" && !entry.chat && entry.task.projectPath && entry.at)
    .map((entry) => `${entry.at}\t${entry.task.projectPath}`);
  const missingKey = [...new Set(missing)].sort().join("\n");
  useEffect(() => {
    if (!missingKey) return;
    for (const line of missingKey.split("\n")) {
      const [at = "", path = ""] = line.split("\t");
      void allComputers.refreshProject(at, path).catch(() => {});
    }
  }, [missingKey]);
  const targets = useMemo<ComputerPullRequestTargets[]>(() => {
    const byHost = new Map<string, Map<string, Set<string>>>();
    for (const entry of joined) {
      if (!entry.prPath || !entry.at) continue;
      const paths = byHost.get(entry.at) ?? new Map<string, Set<string>>();
      const refs = paths.get(entry.prPath) ?? new Set<string>();
      for (const ref of entry.prRefs) refs.add(ref);
      paths.set(entry.prPath, refs);
      byHost.set(entry.at, paths);
    }
    return [...byHost].map(([at, paths]) => ({
      hostId: at,
      client: at === sessionHost ? session.client : allComputers.clientFor(at),
      targets: [...paths].map(([path, refs]) => ({ path, refs: [...refs] })),
    }));
  }, [joined, sessionHost, session.client]);
  const status = useComputerChatPullRequests(targets);
  const hosts = [...new Set(joined.flatMap((entry) => (entry.chat?.chat.done_at && entry.at ? [entry.at] : [])))].sort();
  const doneHours = useDoneRetention(hosts, (at) => (at === sessionHost ? session.client : allComputers.clientFor(at)), hosts.length > 0);
  const fresh = useMemo<BoardItem[]>(
    () =>
      joined.map((entry) => {
        const found = entry.prPath && entry.at ? status[entry.at]?.[entry.prPath] : undefined;
        const prs = found ? chatPullRequests(entry.prRefs, found.found, entry.owned ? found.branch : undefined) : [];
        return boardItem(
          entry.task,
          entry.chat && {
            ...entry.chat,
            run: applyAnswerReceipts(answers, JSON.stringify([entry.at, `${entry.task.projectPath}#${entry.task.sessionId}`]), entry.chat.run),
          },
          pullRequestState(
            prs.map((pr) => pr.state),
            entry.prRefs.length,
          ),
          now,
          entry.at ? retentionOf(doneHours, entry.at) : undefined,
          boardPullRequestMark(prs),
          !entry.prRefs.length || Boolean(found),
          mergeTargetOn(entry.at, boardMergeTarget(prs, entry.prPath ?? undefined)),
        );
      }),
    [joined, status, now, doneHours, answers],
  );
  const [kept, setKept] = useState({ from: fresh, items: fresh });
  if (kept.from !== fresh) setKept({ from: fresh, items: keepEqualEntries(kept.items, fresh, (item) => item.task.id) });
  const items = kept.from === fresh ? kept.items : fresh;
  const counts = useMemo(() => boardCounts(items), [items]);
  return { items, counts };
}
