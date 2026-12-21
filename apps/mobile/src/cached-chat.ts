import type { Reach } from "./all-computers-store";
import type { Client, ProjectPreview, Runs, RunsReply, Snapshot } from "./client";
import type { SavedHost } from "./hosts-store";
import { compactProject, computerChatDisk, type UnconfirmedProject } from "./computer-chat-disk";
import { noteChatProjectOpening, prefetchChatPage } from "./chat-pages";

export type OpenCachedChat = (
  projectPath: string,
  sessionId: number | undefined,
  host?: SavedHost,
  preview?: Snapshot | ProjectPreview,
  expectedTaskId?: string,
) => Client | null;

/** The runs of the later read. A Chat list's marks carry a turn's questions and approvals but not its text, which `seen` may hold. */
function latestRuns(seen: Runs, listed: Runs): Runs {
  if ((listed.seq ?? 0) <= (seen.seq ?? 0)) return seen;
  const runs = Object.fromEntries(
    Object.entries(listed.runs).map(([key, mark]) => {
      const held = seen.runs[key];
      return [key, held && held.startedAt === mark.startedAt ? { ...held, approvals: mark.approvals, questions: mark.questions } : mark];
    }),
  );
  return { ...seen, ...listed, runs };
}

export function cachedSnapshot(
  preview: Snapshot | ProjectPreview | undefined,
  seen: Snapshot | undefined,
  listed: Snapshot | ProjectPreview | undefined,
  chatId?: number,
) {
  if (preview && !preview.previewOnly) return preview;
  const copy = preview ?? listed;
  if (!copy) return seen;
  if (!seen || (chatId !== undefined && !seen.project.state.sessions[chatId])) return copy.previewOnly ? compactProject(copy) : copy;
  const runs = latestRuns(seen.runs, copy.runs);
  return runs === seen.runs ? seen : { ...seen, runs };
}

export function missingChat(state: Snapshot, chatId: number | undefined, expectedTaskId?: string) {
  if (chatId === undefined) return "";
  const chat = state.project.state.sessions[chatId];
  return chat && !chat.archived && (!expectedTaskId || chat.orchestrator?.taskId === expectedTaskId)
    ? ""
    : "This Chat is no longer available on your computer.";
}

export function openForChat(client: Client, path: string, chatId?: number) {
  const opened = client.open(path, { beforeOthers: true });
  if (chatId !== undefined) {
    noteChatProjectOpening(client, path, opened);
    prefetchChatPage(client, path, chatId);
  }
  return opened;
}

let latestRunsRead = 0;

/**
 * Asks for one Chat's turns on their own: a much smaller read than the whole Project, so its question shows first. The
 * answer leaves the other Chats' text out, so it is dropped once another Chat opened.
 */
export function readChatRuns(client: Client, path: string, chatId: number | undefined, show: (runs: RunsReply) => unknown) {
  const read = ++latestRunsRead;
  void client.runs(path, chatId === undefined ? undefined : [chatId]).then(
    (runs) => read === latestRunsRead && show(runs),
    () => {},
  );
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

/** Opens a Chat from what this phone holds: the lists it has read, else the ones it saved before it was last closed. */
export async function openHeldChat(host: SavedHost, path: string, open: (copy?: ProjectPreview | Snapshot) => Client | null, current: () => boolean) {
  if (open()) return true;
  const saved = (await computerChatDisk.readList(host))?.copies.find(([listed]) => listed === path)?.[1];
  return !!saved && current() && !!open(saved);
}
