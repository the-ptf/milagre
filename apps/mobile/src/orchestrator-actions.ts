import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { router } from "expo-router";
import type { AccountsSnapshot } from "@milagre/shared/model";
import type { OrchestratorTask, OrchestratorSendResult } from "@milagre/shared/orchestrator";
import { allComputers } from "./all-computers";
import { peekChatPage, recallChatPage, subscribeChatPage } from "./chat-pages";
import { touchPane } from "./beside-session";
import type { HostView } from "./all-computers-store";
import { hasSavedTaskMessages, opensChat, type BoardItem } from "./orchestrator-board";
import type { Client } from "./client";
import type { Session } from "./session";
import type { OrchestratorHost } from "./use-orchestrator-client";

type TaskTarget = Pick<OrchestratorTask, "projectPath" | "sessionId"> &
  Partial<Pick<OrchestratorTask, "id" | "remoteComputerId" | "remoteTaskId" | "computer">>;
type OpenOptions = { fromSheet?: boolean; design?: { id: string; version: number } };

function cachedTaskId(view: HostView, task: TaskTarget) {
  if (!task.projectPath || task.sessionId === null) return;
  return view.copies.get(task.projectPath)?.project.state.sessions[task.sessionId]?.orchestrator?.taskId;
}

/** The phone's view of the computer a task's Chat runs on: the Orchestrator's home, or a paired one the home sent it to. The peer IDs are local to the home, so match the executing task before falling back to a unique name. */
export function taskHost(task: TaskTarget, homeHostId: string | null | undefined, views: readonly HostView[]): string | undefined {
  if (!task.remoteComputerId) return homeHostId ?? undefined;
  const peers = views.filter((view) => view.hostId !== homeHostId);
  const matches = task.remoteTaskId ? peers.filter((view) => cachedTaskId(view, task) === task.remoteTaskId) : [];
  if (matches.length) return matches.length === 1 ? matches[0]?.hostId : undefined;
  const named = peers.filter((view) => view.name === task.computer);
  const only = named.length === 1 ? named[0] : undefined;
  return only && !cachedTaskId(only, task) ? only.hostId : undefined;
}

function savedSource(task: TaskTarget, session: Session, hostId: string) {
  const { projectPath, sessionId } = task;
  if (!projectPath || sessionId === null) return;
  const local = hostId === session.client?.url;
  const copy =
    (local && session.snapshot?.project.path === projectPath ? session.snapshot : local ? session.cachedProject(projectPath) : undefined) ??
    allComputers.viewOf(hostId)?.copies.get(projectPath);
  const chat = copy?.project.state.sessions[sessionId];
  const expected = task.remoteComputerId ? task.remoteTaskId : task.id;
  if (
    !copy ||
    copy.project.path !== projectPath ||
    !chat ||
    chat.archived ||
    (task.remoteComputerId && !expected) ||
    (expected && chat.orchestrator?.taskId !== expected)
  )
    return;
  return { copy, sessionId, key: `${hostId}|${projectPath}#${sessionId}` };
}

function readable(source: ReturnType<typeof savedSource>) {
  return !!source && hasSavedTaskMessages(source.copy, source.sessionId, peekChatPage(source.key)?.messages.length);
}

export function useSavedTaskChat(item: BoardItem | undefined, session: Session, homeHostId: string | null) {
  const hostId = item?.away?.reason === "offline" && taskHost(item.task, homeHostId ?? session.client?.url, allComputers.views());
  const source = hostId && item ? savedSource(item.task, session, hostId) : undefined;
  const key = source?.key;
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!key) return () => {};
      const unsubscribe = subscribeChatPage(key, notify);
      void recallChatPage(key);
      return unsubscribe;
    },
    [key],
  );
  return useSyncExternalStore(subscribe, () => readable(source));
}

/** Opens the task's Chat on its computer, switching the phone to it when the open Chat is on another one; `design` opens that design over it. */
export async function openTaskChat(task: TaskTarget, session: Session, homeHostId: string | null, { fromSheet = false, design }: OpenOptions = {}) {
  const projectPath = task.projectPath;
  const sessionId = task.sessionId;
  if (!projectPath || sessionId === null || !session.client) return;
  const hostId = taskHost(task, homeHostId ?? session.client.url, allComputers.views());
  if (!hostId) throw new Error(`Pair ${task.computer ?? "that computer"} with this phone to open its Chats.`);
  const expected = task.remoteTaskId ?? task.id;
  const view = allComputers.viewOf(hostId);
  const local = hostId === session.client.url;
  const host = local ? undefined : allComputers.hostFor(hostId);
  if (!local && !host) throw new Error("This computer is no longer paired.");
  if (view?.state === "offline") {
    const source = savedSource(task, session, hostId);
    if (!source) return false;
    const version = session.navigationVersion();
    await recallChatPage(source.key);
    if (session.navigationVersion() !== version) return;
    if (!readable(source) || !session.openCachedChat(projectPath, sessionId, host, source.copy, expected)) return false;
  } else if (host && !session.openCachedChat(projectPath, sessionId, host, undefined, expected)) {
    if (!(await session.openNotificationTarget(host, projectPath, sessionId, expected))) return;
  }
  if (fromSheet) router.back();
  router.push({ pathname: "/chat", params: { projectPath, hostId, id: String(sessionId), back: "angelo", angeloHome: homeHostId ?? session.client.url } });
  if (!design) return;
  touchPane("routed");
  router.push({ pathname: "/artifact-sheet", params: { hostId, chatId: `${projectPath}#${sessionId}`, id: design.id, version: String(design.version) } });
}

/** The task's sheet: the only place to act before it has a Chat, and what's left to show when its computer can't be reached. */
function openTaskSheet(id: string, error?: string) {
  router.push({ pathname: "/orchestrator-task", params: error ? { id, error } : { id } });
}

/** A tapped task opens its Chat when this phone can show it, and its sheet otherwise (or when opening fails). */
export async function openBoardItem(item: BoardItem | undefined, taskId: string, session: Session, homeHostId: string | null, options?: OpenOptions) {
  if (!item || !session.client || !opensChat(item)) return openTaskSheet(taskId);
  try {
    if ((await openTaskChat(item.task, session, homeHostId, options)) === false) openTaskSheet(taskId);
  } catch (failure) {
    openTaskSheet(taskId, failure instanceof Error ? failure.message : String(failure));
  }
}

/** Opens the Orchestrator's own Chat on its home computer, made on first use. */
export async function openAssistantChat(home: { client: Client | null; hostId: string | null }, session: Session) {
  if (!home.client || !session.client) return;
  const chat = await home.client.call<{ projectPath: string; sessionId: number }>("orchestrator:assistant:open", []);
  const hostId = home.hostId ?? session.client.url;
  if (hostId !== session.client.url) {
    const host = allComputers.hostFor(hostId);
    if (!host || !(await session.openNotificationTarget(host, chat.projectPath, chat.sessionId))) throw new Error("Couldn't reach Angelo's computer.");
  }
  router.push({ pathname: "/chat", params: { projectPath: chat.projectPath, hostId, id: String(chat.sessionId), back: "angelo" } });
}

export function taskChatKey(task: OrchestratorTask) {
  return task.projectPath && task.sessionId !== null ? `${task.projectPath}#${task.sessionId}` : null;
}

const names = new WeakMap<object, Map<string, string>>();

export function accountName(known: Map<string, string>, task: OrchestratorTask) {
  return task.provider && task.accountId ? (known.get(`${task.provider}:${task.accountId}`) ?? null) : null;
}

/** The connected computer's saved accounts by provider and id, to name the account a task runs on. */
export function useAccountNames(client: { call: <T>(method: string, args: unknown[]) => Promise<T> } | null) {
  const [known, setKnown] = useState<Map<string, string>>(() => (client ? (names.get(client) ?? new Map()) : new Map()));
  useEffect(() => {
    if (!client) return;
    let live = true;
    void (async () => {
      const snapshot = await client.call<AccountsSnapshot>("accounts:list", [false]).catch(() => null);
      if (!snapshot) return;
      const next = new Map<string, string>();
      for (const provider of snapshot.providers ?? []) for (const account of provider.accounts) next.set(`${provider.provider}:${account.id}`, account.label);
      names.set(client, next);
      if (live) setKnown(next);
    })();
    return () => {
      live = false;
    };
  }, [client]);
  return known;
}

export async function openSentChat(result: OrchestratorSendResult, session: Session, homeHostId: string | null) {
  if (result && !("id" in result)) await openTaskChat(result, session, homeHostId);
  return true;
}

/** The client of the computer a task's Chat runs on; `home` is the Orchestrator's computer. */
export function taskClient(task: OrchestratorTask, session: Session, home: OrchestratorHost) {
  const here = session.client?.url;
  const at = taskHost(task, home.hostId ?? here, allComputers.views());
  if (!at) throw new Error(`Pair ${task.computer ?? "that computer"} with this phone to answer it.`);
  const client = at === here ? session.client : at === home.hostId ? home.client : allComputers.clientFor(at);
  if (!client) throw new Error("Reconnect to answer it.");
  return client;
}
