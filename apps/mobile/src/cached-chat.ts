import type { Reach } from "./all-computers-store";
import type { Client, ProjectPreview, Snapshot } from "./client";
import type { SavedHost } from "./hosts-store";
import { compactProject, type UnconfirmedProject } from "./computer-chat-disk";
import { noteChatProjectOpening, prefetchChatPage } from "./chat-pages";

export type OpenCachedChat = (
  projectPath: string,
  sessionId: number | undefined,
  host?: SavedHost,
  preview?: Snapshot | ProjectPreview,
  expectedTaskId?: string,
) => Client | null;

export function cachedSnapshot(preview: Snapshot | ProjectPreview | undefined, seen: Snapshot | undefined, listed: Snapshot | ProjectPreview | undefined) {
  if (preview && !preview.previewOnly) return preview;
  const copy = preview ?? listed;
  return seen ?? (copy && (copy.previewOnly ? compactProject(copy) : copy));
}

export function missingChat(state: Snapshot, chatId: number | undefined, expectedTaskId?: string) {
  if (chatId === undefined) return "";
  const chat = state.project.state.sessions[chatId];
  return chat && !chat.archived && (!expectedTaskId || chat.orchestrator?.taskId === expectedTaskId)
    ? ""
    : "This Chat is no longer available on your computer.";
}

export function openForChat(client: Client, path: string, chatId?: number) {
  const opened = client.open(path);
  if (chatId !== undefined) {
    noteChatProjectOpening(client, path, opened);
    prefetchChatPage(client, path, chatId);
  }
  return opened;
}

export function startCachedOpen(client: Client, snapshot: Snapshot, chatId?: number) {
  const opening = openForChat(client, snapshot.project.path, snapshot.project.state.messagesInChats ? chatId : undefined);
  const pending: UnconfirmedProject = { snapshot, opening, chatId };
  return { pending, opening };
}

export function canOpenCached(
  copy: Snapshot | undefined | null,
  path: string,
  chatId: number | undefined,
  state: Reach | undefined,
  taskId?: string,
): copy is Snapshot {
  if (!copy || copy.project.path !== path) return false;
  if (chatId === undefined) return state === "online" && Object.keys(copy.project.state.worktrees).length > 0;
  return !missingChat(copy, chatId, taskId);
}
