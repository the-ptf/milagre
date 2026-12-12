import { useEffect, useState } from "react";
import { router } from "expo-router";
import type { AccountsSnapshot } from "@milagre/shared/model";
import type { OrchestratorTask, OrchestratorSendResult } from "@milagre/shared/orchestrator";
import { allComputers } from "./all-computers";
import { peekChatPage, recallChatPage } from "./chat-pages";
import { touchPane } from "./beside-session";
import type { HostView } from "./all-computers-store";
import { hasSavedTaskMessages, opensChat, type BoardItem } from "./orchestrator-board";
import type { Client } from "./client";
import type { Session } from "./session";
import type { OrchestratorHost } from "./use-orchestrator-client";

/** The phone's view of the computer a task's Chat runs on: the Orchestrator's home, or a paired one the home sent it to, by name. */
export function taskHost(
  task: Partial<Pick<OrchestratorTask, "remoteComputerId" | "computer">>,
  homeHostId: string | null | undefined,
  views: readonly HostView[],
): string | undefined {
  if (!task.remoteComputerId) return homeHostId ?? undefined;
  return views.find((view) => view.hostId !== homeHostId && view.name === task.computer)?.hostId;
}

/** Opens the task's Chat on its computer, switching the phone to it when the open Chat is on another one; `design` opens that design over it. */
export async function openTaskChat(
  task: Pick<OrchestratorTask, "projectPath" | "sessionId"> & Partial<Pick<OrchestratorTask, "remoteComputerId" | "computer">>,
  session: Session,
  homeHostId: string | null,
  { fromSheet = false, design }: { fromSheet?: boolean; design?: { id: string; version: number } } = {},
) {
  const projectPath = task.projectPath;
  const sessionId = task.sessionId;
  if (!projectPath || sessionId === null || !session.client) return;
  const hostId = taskHost(task, homeHostId ?? session.client.url, allComputers.views());
  if (!hostId) throw new Error(`Pair ${task.computer ?? "that computer"} with this phone to open its Chats.`);
  const view = allComputers.viewOf(hostId);
  const local = hostId === session.client.url;
  const host = local ? undefined : allComputers.hostFor(hostId);
  if (!local && !host) throw new Error("This computer is no longer paired.");
  if (view?.state === "offline") {
    const copy = (local && session.cachedProject(projectPath)) || view.copies.get(projectPath);
    const key = `${hostId}|${projectPath}#${sessionId}`;
    const version = session.navigationVersion();
    await recallChatPage(key);
    if (session.navigationVersion() !== version) return;
    if (!hasSavedTaskMessages(copy, sessionId, peekChatPage(key)?.messages.length)) return false;
    if (!session.openCachedChat(projectPath, sessionId, host, copy)) return false;
  } else if (host && !session.openCachedChat(projectPath, sessionId, host)) {
    if (!(await session.openNotificationTarget(host, projectPath, sessionId))) return;
  }
  if (fromSheet) router.back();
  router.push({ pathname: "/chat", params: { projectPath, hostId, id: String(sessionId), back: "angelo" } });
  if (!design) return;
  touchPane("routed");
  router.push({ pathname: "/artifact-sheet", params: { hostId, chatId: `${projectPath}#${sessionId}`, id: design.id, version: String(design.version) } });
}

/** The task's sheet: the only place to act before it has a Chat, and what's left to show when its computer can't be reached. */
function openTaskSheet(id: string, error?: string) {
  router.push({ pathname: "/orchestrator-task", params: error ? { id, error } : { id } });
}

/** A tapped task opens its Chat when this phone can show it, and its sheet otherwise (or when opening fails). */
export async function openBoardItem(item: BoardItem | undefined, taskId: string, session: Session, homeHostId: string | null) {
  if (!item || !session.client || !opensChat(item)) return openTaskSheet(taskId);
  try {
    if ((await openTaskChat(item.task, session, homeHostId)) === false) openTaskSheet(taskId);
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
