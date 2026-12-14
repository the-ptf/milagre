import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { chatPullRequests, ownsWorktree } from "@milagre/shared/chats";
import { pullRequestState, type OrchestratorTask } from "@milagre/shared/orchestrator";
import { boardMergeTarget, boardPullRequestMark, type BoardMergeTarget } from "@milagre/shared/pr-blockers";
import { allComputers, useComputerViews } from "./all-computers";
import { retentionOf, useDoneRetention } from "./done-retention";
import { taskHost } from "./orchestrator-actions";
import type { HostView, ProjectCopy } from "./all-computers-store";
import { boardItem, boardCounts, hasTaskChat, withAway, withoutAsks, type BoardItem, type TaskAway, type TaskChat } from "./orchestrator-board";
import { keepEqualEntries } from "./keep-equal";
import { sentAnswers, waitingKeys, withAnswers, type AnswersState } from "./orchestrator-answers";
import { useListSnapshot, useSession } from "./session";
import { useComputerChatPullRequests, type ComputerPullRequestTargets } from "./use-chat-pull-requests";

type Joined = { task: OrchestratorTask; chat?: TaskChat; prPath?: string; prRefs: string[]; owned?: boolean };

/** Why this phone can't reach a started task's computer, or null when it can. */
function awayOf(task: OrchestratorTask, at: string | undefined, view: HostView | undefined): TaskAway | null {
  if (!hasTaskChat(task)) return null;
  if (!at) return task.remoteComputerId ? { computer: task.computer ?? "Its computer", reason: "unpaired", seen: 0 } : null;
  return view?.state === "offline" ? { computer: view.name, reason: "offline", seen: view.lastSuccess } : null;
}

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

/** Answers this phone sent that their computers haven't confirmed yet, and the ones that failed. */
export function useAnswers(): AnswersState {
  return useSyncExternalStore(sentAnswers.subscribe, sentAnswers.get);
}

function useNow(every: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

const mergeTargetOn = (hostId: string | null | undefined, target: BoardMergeTarget | null) => (hostId && target ? { ...target, hostId } : null);

/** The Orchestrator's tasks joined to their Chats, runs and PRs, as board cards. `homeHostId` is the computer the
 * Orchestrator runs on, which may not be the open Chat's. Until `confirmed`, no card shows what its Chat waits on. */
export function useOrchestratorBoard(tasks: readonly OrchestratorTask[], homeHostId: string | null, confirmed = true) {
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
        const linked = join(task, copy);
        return { ...linked, chat: linked.chat && !confirmed ? withoutAsks(linked.chat) : linked.chat, at, away: awayOf(task, at, view) };
      }),
    [tasks, snapshot, views, home, sessionHost, cachedProject, confirmed],
  );
  const missing = joined.filter((entry) => hasTaskChat(entry.task) && !entry.chat && entry.at).map((entry) => `${entry.at}\t${entry.task.projectPath}`);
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
        const item = boardItem(
          entry.task,
          entry.chat,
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
        return withAway(item, entry.away, now);
      }),
    [joined, status, now, doneHours],
  );
  const [kept, setKept] = useState({ from: fresh, items: fresh });
  if (kept.from !== fresh) setKept({ from: fresh, items: keepEqualEntries(kept.items, fresh, (item) => item.task.id) });
  const listed = kept.from === fresh ? kept.items : fresh;
  useEffect(() => sentAnswers.confirm(waitingKeys(fresh)), [fresh]);
  const sending = useAnswers();
  const items = useMemo(() => withAnswers(listed, sending), [listed, sending]);
  const counts = useMemo(() => boardCounts(items), [items]);
  return { items, counts };
}
