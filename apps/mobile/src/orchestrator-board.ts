import {
  autopilotPending,
  boardColumn,
  designsOffered,
  placedColumn,
  taskBlockedText,
  taskLimitText,
  taskDesignPick,
  taskDoneAt,
  taskOutcomeDetail,
  type BoardColumn,
  type BoardPullRequest,
  type DesignPick,
  type OrchestratorTask,
} from "@milagre/shared/orchestrator";
import { chatActivity } from "@milagre/shared/chat-activity";
import { agentOpening, startingStatus, startLabel, WORKING_ROUTING } from "@milagre/shared/orchestrator-thread";
import type { BoardMergeTarget, BoardPullRequestMark } from "@milagre/shared/pr-blockers";
import { DONE_DEFAULTS, doneCountdown } from "@milagre/shared/done";
import type { AgentRun } from "@milagre/shared/agent-runs";
import type { AgentModels, AgentSession, ChatMessage, ModelProvider, QuestionRequest } from "@milagre/shared/model";
import { MODEL_CATALOG } from "@milagre/shared/model-options";
import { effortCopy } from "@milagre/shared/model-copy";
import { pendingAsk, subchatState, type PendingAsk } from "@milagre/shared/subchat-states";
import { chatMark, type ChatMark } from "./indicators.ts";
import { seenAgo } from "./seen-ago.ts";

export const BOARD_TABS: { id: BoardColumn; label: string }[] = [
  { id: "running", label: "Running" },
  { id: "needs", label: "Needs you" },
  { id: "review", label: "In review" },
  { id: "done", label: "Done" },
];

export type TaskChat = { chat: AgentSession; run?: AgentRun; messages?: ChatMessage[] };
export type PullRequestState = BoardPullRequest;
type BoardKind = "deciding" | "waiting" | "needs-answer" | "needs-project" | "failed" | "chat" | "loading" | "remote";

export type BoardItem = {
  task: OrchestratorTask;
  column: BoardColumn;
  kind: BoardKind;
  mark: ChatMark | null;
  detail: string;
  /** The designs its Chat offered and waits for the owner to pick from, and why; null when it waits on nothing of the kind. */
  designPick: DesignPick | null;
  pullRequest: PullRequestState;
  pullRequestMark: BoardPullRequestMark | null;
  inSidebar: boolean;
  countdown: string | null;
  ask: PendingAsk<QuestionRequest> | null;
  /** False while the task Chat's pull requests haven't been read yet, so `pullRequest` and `column` are guesses. */
  pullRequestKnown: boolean;
  /** Its open PR and the computer it is on, to merge or open from the Orchestrator's thread. */
  mergeTarget: (BoardMergeTarget & { hostId: string }) | null;
  /** What its agent is doing after it started, until it writes. */
  opening: string | null;
  /** The computer its Chat runs on, when this phone can't reach it; null while it can. */
  away?: TaskAway | null;
  /** When its Chat became Done (ms), for Today. */
  doneAt?: number | null;
};

export type TaskAway = { computer: string; reason: "offline" | "unpaired"; seen: number };

export function withAway(item: BoardItem, away: TaskAway | null, now: number): BoardItem {
  if (!away || !hasTaskChat(item.task)) return item;
  return { ...item, away, mark: null, opening: null, ask: null, designPick: null, mergeTarget: null, countdown: null, detail: awayDetail(away, now) };
}

function awayDetail(away: TaskAway, now: number): string {
  if (away.reason === "unpaired") return `${away.computer} isn't paired with this phone`;
  return [`${away.computer} offline`, seenAgo(away.seen, now)].filter(Boolean).join(" · ");
}

export function awayCopy({ computer, reason }: TaskAway, saved: boolean, inChat: boolean) {
  if (reason === "unpaired")
    return {
      title: `${computer} isn't paired with this phone`,
      body: `You can read the task and its routing details here. Pair ${computer} in Settings › Computers to open the Chat.`,
    };
  return {
    title: `${computer} isn't connected`,
    body: !saved
      ? `This phone has no saved messages for this Chat. You can read the task and its routing details while you wait for ${computer} to reconnect.`
      : inChat
        ? `You're reading a saved copy. Queued replies stay with this Chat. If Angelo replaces it, review unsent replies in the new Chat before sending them there.`
        : `Open the saved copy to read messages or queue a reply while you wait for ${computer} to reconnect.`,
  };
}

export function hasTaskChat(task: OrchestratorTask): boolean {
  return (task.state === "started" || task.state === "failed") && !!task.projectPath && task.sessionId !== null;
}

export function opensChat({ task, away }: BoardItem, target: "task" | "chat" = "task"): boolean {
  return hasTaskChat(task) && (target === "chat" || task.state === "started") && away?.reason !== "unpaired";
}

export function hasSavedTaskMessages(
  copy: { previewOnly?: boolean; project: { state: { messagesInChats?: boolean; messages?: readonly Pick<ChatMessage, "session_id">[] } } } | undefined,
  sessionId: number,
  pageLength = 0,
): boolean {
  if (!copy) return false;
  const { state } = copy.project;
  if (copy.previewOnly || state.messagesInChats) return pageLength > 0;
  return !!state.messages?.some((message) => message.session_id === sessionId);
}

const NEEDS_YOU = new Set<ChatMark>(["question", "waiting", "interrupted", "failed"]);

function doneItemCountdown(column: BoardColumn, chat: AgentSession, retentionHours: number, now: number): string | null {
  return column === "done" ? doneCountdown(chat, retentionHours, now) : null;
}

const askUnless = (run: AgentRun | undefined, autopilot: unknown) => (autopilot ? null : pendingAsk(run));

/** The Chat without what its run waits on, for while Angelo's snapshot is unconfirmed: that ask may be answered already. */
export function withoutAsks(chat: TaskChat): TaskChat {
  return chat.run?.approvals?.length || chat.run?.questions?.length ? { ...chat, run: { ...chat.run, approvals: [], questions: [] } } : chat;
}

type Base = Pick<
  BoardItem,
  "task" | "pullRequest" | "pullRequestMark" | "inSidebar" | "countdown" | "ask" | "pullRequestKnown" | "mergeTarget" | "opening" | "designPick"
>;

/** A task with no Chat to follow yet: still routing, counting down, asking, unplaced, failed, or starting. */
function beforeChat(task: OrchestratorTask, base: Base, now: number): BoardItem | null {
  if (task.state === "routing") return { ...base, column: "running", kind: "deciding", mark: null, detail: startingStatus(task) ?? WORKING_ROUTING };
  if (task.state === "waiting") return { ...base, column: "running", kind: "waiting", mark: null, detail: startLabel(task, now, "Starts in") ?? "" };
  if (task.state === "needs-answer")
    return { ...base, column: "needs", kind: "needs-answer", mark: null, detail: task.question?.text ?? "Waiting for your answer." };
  if (task.state === "needs-project")
    return { ...base, column: "needs", kind: "needs-project", mark: null, detail: task.reason.project ?? "No Project fits. Pick one to start." };
  if (task.state === "failed") return { ...base, column: "needs", kind: "failed", mark: "failed", detail: task.error ?? "Couldn't start this task." };
  return null;
}

/** `retentionHours`: how long the task's computer keeps a Done Chat before archiving it, for the countdown on Done cards. */
export function boardItem(
  task: OrchestratorTask,
  chat: TaskChat | undefined,
  pullRequest: PullRequestState,
  now: number,
  retentionHours: number = DONE_DEFAULTS.retentionHours,
  pullRequestMark: BoardPullRequestMark | null = null,
  pullRequestKnown = true,
  mergeTarget: BoardItem["mergeTarget"] = null,
): BoardItem {
  const base: Base = {
    task,
    pullRequest,
    pullRequestMark,
    inSidebar: false,
    countdown: null,
    ask: null,
    pullRequestKnown,
    mergeTarget,
    opening: null,
    designPick: null,
  };
  const early = beforeChat(task, base, now);
  if (early) return early;
  if (!chat && task.remoteComputerId)
    return { ...base, column: "running", kind: "remote", mark: null, detail: `Running on ${task.computer ?? "another computer"}` };
  if (!chat) return { ...base, column: "running", kind: "loading", mark: null, detail: "Starting…", opening: agentOpening(task, undefined) };
  const mark = chatMark(chat.chat, chat.run, chat.messages ?? []);
  const state = subchatState({ key: `${task.projectPath}#${task.sessionId}`, title: task.title, session: chat.chat, run: chat.run ?? null }, now);
  const done = !!chat.chat.done_at || !!chat.chat.archived;
  const autopilot = NEEDS_YOU.has(mark) ? autopilotPending(task, chat.run, now) : null;
  const limit = chat.run ? null : taskLimitText(task, new Date(now));
  const blocked = taskBlockedText(chat.chat, Boolean(chat.run));
  const asks = (NEEDS_YOU.has(mark) && !autopilot) || state.kind === "failed" || state.kind === "stopped" || Boolean(limit);
  const needsYou = asks || Boolean(blocked);
  const active = Boolean(chat.run) || chatActivity(chat.chat, undefined).activity === "background";
  const offered = designsOffered(chat.chat);
  const column = boardColumn({
    picking: offered.length > 0,
    done,
    needsYou,
    active,
    outcome: task.outcome,
    pullRequest,
    placed: placedColumn(chat.chat),
    finished: !chat.run && (chat.chat.summary?.lastOutcome === "completed" || (chat.chat.summary?.count ?? chat.messages?.length ?? 0) > 1),
  });
  const pick = taskDesignPick(offered, { column, pullRequest, waiting: asks, blocked });
  return {
    ...base,
    opening: agentOpening(task, chat.run, chat.chat),
    inSidebar: chat.chat.orchestrator?.hidden === false,
    countdown: doneItemCountdown(column, chat.chat, retentionHours, now),
    column,
    kind: "chat",
    mark: autopilot ? null : mark,
    ask: askUnless(chat.run, autopilot),
    detail: autopilot
      ? `Answering for you in ${Math.max(1, Math.ceil(((autopilot.until ?? now) - now) / 1000))} s unless you answer first: ${autopilot.summary}`
      : (blocked ??
        limit ??
        pick.text ??
        (!needsYou && (column === "needs" || column === "review") ? taskOutcomeDetail(task.outcome, pullRequest) : null) ??
        state.detail),
    designPick: pick.pick,
    doneAt: taskDoneAt(chat.chat, Boolean(chat.run)),
  };
}

/** The PR mark a card leads with: only once the task's work is in review or done. */
export function shownPullRequestMark(item: BoardItem): BoardPullRequestMark | null {
  return item.column === "review" || item.column === "done" ? item.pullRequestMark : null;
}

export function boardCounts(items: readonly BoardItem[]): Record<BoardColumn, number> {
  const counts: Record<BoardColumn, number> = { running: 0, needs: 0, review: 0, done: 0 };
  for (const item of items) if (item.task.state !== "routing") counts[item.column]++;
  return counts;
}

/** Newest first, so a task sent a moment ago lands on top of its column. */
export function columnItems(items: readonly BoardItem[], column: BoardColumn): BoardItem[] {
  return items.filter((item) => item.task.state !== "routing" && item.column === column).sort((a, b) => b.task.createdAt - a.task.createdAt);
}

export function modelName(provider: ModelProvider | null, model: string | null, reported?: AgentModels | null): string {
  if (!model) return "No model";
  const found = (provider ? reported?.[provider]?.find((entry) => entry.id === model) : undefined) ?? MODEL_CATALOG.find((entry) => entry.id === model);
  return found?.name ?? model;
}

export function modelAndEffort(provider: ModelProvider | null, model: string | null, effort: string | null, reported?: AgentModels | null): string {
  const name = modelName(provider, model, reported);
  return effort ? `${name} · ${effortCopy(effort).name}` : name;
}

export function projectName(path: string | null, projects: readonly { path: string; name?: string }[]): string {
  if (!path) return "No Project";
  return projects.find((project) => project.path === path)?.name || path.split("/").findLast(Boolean) || path;
}

/** A slot reel's strip: the other options cycling past, then the one that was picked, last. */
export function relativeAge(at: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - at) / 60000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}
