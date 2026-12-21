import { useCallback, useEffect, useSyncExternalStore } from "react";
import type { ChatMessage } from "@milagre/shared/model";
import type { ChatPage } from "./client.ts";
import { ChatWindowCache, mergeChatPage, prependChatPage } from "@milagre/shared/chat-window-cache";

type PageClient = { url: string; chatMessages: (projectPath: string, chatId: number, options?: { before?: number; turns?: number }) => Promise<ChatPage> };
export type ChatWindow = ChatPage & { loading: boolean; error?: string };

const TURNS = 20;
const FIRST_TURNS = 6;
const TAIL = 2;
const RETRY_DELAYS = [500, 1500] as const;
const EMPTY: ChatWindow = Object.freeze({ messages: [], hasMore: false, total: 0, loading: true }) as ChatWindow;
const NONE: ChatWindow = Object.freeze({ messages: [], hasMore: false, total: 0, loading: false }) as ChatWindow;
const windows = new ChatWindowCache<ChatWindow>({ maxChats: 6, maxBytes: 4 * 1024 * 1024, turns: TURNS });
const listeners = new Map<string, Set<() => void>>();
const openings = new Map<string, Promise<unknown>>();

export function noteChatProjectOpening(client: PageClient, projectPath: string, opened: Promise<unknown>) {
  const key = `${client.url}|${projectPath}`;
  openings.set(key, opened);
  const settled = () => {
    if (openings.get(key) === opened) openings.delete(key);
  };
  void opened.then(settled, settled);
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const OPEN_FIRST = /Open the Project before reading its messages/;
const TIMED_OUT = /too long|timed out/i;

async function readPage(client: PageClient, projectPath: string, chatId: number, options: { before?: number; turns: number }) {
  const opening = openings.get(`${client.url}|${projectPath}`);
  try {
    return await client.chatMessages(projectPath, chatId, options);
  } catch (error) {
    if (!opening || !OPEN_FIRST.test(errorText(error))) throw error;
    await opening;
    return client.chatMessages(projectPath, chatId, options);
  }
}

async function readPageWithRetry(client: PageClient, projectPath: string, chatId: number, options: { before?: number; turns: number }, retries: number) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await readPage(client, projectPath, chatId, options);
    } catch (error) {
      if (attempt >= retries || !foreground || OPEN_FIRST.test(errorText(error)) || TIMED_OUT.test(errorText(error))) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS[attempt]));
      if (!foreground) throw error;
    }
  }
}

export type PageDisk = { read(key: string): Promise<ChatPage | null>; write(key: string, page: ChatPage): Promise<void> };
let disk: PageDisk | null = null;
export function setChatPageDisk(next: PageDisk | null) {
  disk = next;
}
const SAVE_DELAY_MS = 300;
const saves = new Map<string, { timer: ReturnType<typeof setTimeout>; page: ChatPage }>();
function flushSave(key: string) {
  const pending = saves.get(key);
  if (!pending) return;
  clearTimeout(pending.timer);
  saves.delete(key);
  void disk?.write(key, pending.page);
}

function save(key: string, { messages, hasMore, total }: ChatPage) {
  if (!disk) return;
  clearTimeout(saves.get(key)?.timer);
  saves.set(key, { timer: setTimeout(() => flushSave(key), SAVE_DELAY_MS), page: { messages, hasMore, total } });
  if (!foreground) flushSave(key);
}

function set(key: string, next: ChatWindow, persist = true) {
  windows.set(key, next);
  for (const listener of Array.from(listeners.get(key) ?? [])) listener();
  if (persist && !next.loading && !next.error) save(key, next);
}

const recalls = new Map<string, Promise<void>>();
export function recallChatPage(key: string): Promise<void> | undefined {
  if (windows.has(key) || !disk) return;
  const pending = recalls.get(key);
  if (pending) return pending;
  const read = disk
    .read(key)
    .then((kept) => {
      const shown = windows.get(key);
      if (kept?.messages.length && (!shown || (shown.error && !shown.messages.length))) set(key, { ...kept, loading: !shown?.error, error: shown?.error });
    })
    .catch(() => {})
    .finally(() => recalls.delete(key));
  recalls.set(key, read);
  return read;
}

export function mergeTail(current: ChatPage, tail: ChatPage): ChatPage | null {
  const first = tail.messages[0];
  if (!first) return { ...current, messages: [], hasMore: false, total: tail.total };
  const start = current.messages.findIndex((message) => message.id === first.id);
  if (start < 0) return current.messages.length && tail.hasMore ? null : { ...tail };
  const messages = [...current.messages.slice(0, start), ...tail.messages];
  const same =
    messages.length === current.messages.length &&
    messages.every((message, index) => current.messages[index] !== undefined && sameMessage(message, current.messages[index]));
  return same && tail.total === current.total
    ? current
    : { messages, hasMore: current.hasMore || start > 0 ? current.hasMore : tail.hasMore, total: tail.total };
}
const sameMessage = (a: ChatMessage, b: ChatMessage) => a === b || JSON.stringify(a) === JSON.stringify(b);

const busy = new Map<string, Promise<void>>();
const earlierLoads = new Map<string, Promise<void>>();
const again = new Map<string, () => Promise<void>>();
function run(key: string, work: () => Promise<void>, mode: "refresh" | "retry" = "refresh"): Promise<void> {
  const pending = busy.get(key);
  if (pending && mode === "refresh") {
    again.set(key, work);
    return pending;
  }
  const next = (pending ? pending.then(work) : work()).finally(() => {
    if (busy.get(key) !== next) return;
    busy.delete(key);
    const queued = again.get(key);
    again.delete(key);
    if (queued) void run(key, queued);
    else settleTrim(key);
  });
  busy.set(key, next);
  return next;
}

const pendingTrims = new Map<string, () => boolean>();
function settleTrim(key: string) {
  if (busy.has(key) || earlierLoads.has(key)) return;
  const canTrim = pendingTrims.get(key);
  pendingTrims.delete(key);
  if (canTrim?.()) trimNow(key);
}
function trimNow(key: string) {
  if (!windows.trim(key)) return;
  for (const listener of Array.from(listeners.get(key) ?? [])) listener();
}

export function trimChatPage(key: string, canTrim: () => boolean) {
  if (busy.has(key) || earlierLoads.has(key)) {
    pendingTrims.set(key, canTrim);
    return;
  }
  pendingTrims.delete(key);
  if (canTrim()) trimNow(key);
}

// iOS closes the phone's sockets when the app leaves the foreground, so a read on its way then fails without the
let foreground = true;
let departures = 0;
const cutOff = new Map<string, () => Promise<void>>();
export function setChatPagesForeground(next: boolean) {
  if (foreground === next) return;
  foreground = next;
  if (!next) {
    departures++;
    for (const key of saves.keys()) flushSave(key);
    return;
  }
  const resumed = [...cutOff];
  cutOff.clear();
  for (const [key, work] of resumed) if (listeners.has(key)) void run(key, work);
}

const partial = new Set<string>();

async function load(key: string, client: PageClient, projectPath: string, chatId: number) {
  const current = windows.get(key);
  if (current) set(key, { ...current, loading: true, error: undefined });
  else void recallChatPage(key);
  const departed = departures;
  try {
    if (windows.get(key)?.messages.length) {
      const page = await readPageWithRetry(client, projectPath, chatId, { turns: TURNS }, 2);
      partial.delete(key);
      set(key, { ...mergeChatPage(windows.get(key), page), loading: false });
      return;
    }
    const first = await readPageWithRetry(client, projectPath, chatId, { turns: FIRST_TURNS }, 2);
    if (!first.hasMore) {
      partial.delete(key);
      set(key, { ...mergeChatPage(windows.get(key), first), loading: false });
      return;
    }
    if (!windows.get(key)?.messages.length) {
      partial.add(key);
      set(key, { ...first, loading: true }, false);
    }
    const page = await readPageWithRetry(client, projectPath, chatId, { turns: TURNS }, 2);
    partial.delete(key);
    set(key, { ...mergeChatPage(windows.get(key), page), loading: false });
  } catch (error) {
    const wasPartial = partial.has(key);
    partial.delete(key);
    if (departed !== departures) {
      const shown = windows.get(key);
      if (shown?.messages.length) set(key, { ...shown, loading: false }, !wasPartial);
      const work = () => load(key, client, projectPath, chatId);
      if (foreground) void run(key, work);
      else cutOff.set(key, work);
      return;
    }
    set(key, { ...(windows.get(key) ?? EMPTY), loading: false, error: errorText(error) });
  }
}

export function savedChange(changed: unknown): unknown {
  if (!changed || typeof changed !== "object" || !("project" in changed)) return changed;
  const project = (changed as { project?: { state?: unknown } }).project;
  return project?.state ?? project;
}

async function refreshTail(key: string, client: PageClient, projectPath: string, chatId: number) {
  const current = windows.get(key);
  if (!current || current.loading || current.error) return load(key, client, projectPath, chatId);
  try {
    const tail = await readPageWithRetry(client, projectPath, chatId, { turns: TAIL }, 1);
    const latest = windows.get(key) ?? current;
    const merged = mergeTail(latest, tail);
    if (!merged) return load(key, client, projectPath, chatId);
    if (merged !== latest) set(key, { ...merged, loading: false });
  } catch {}
}

export function refreshChatPage(key: string, client: PageClient, projectPath: string, chatId: number) {
  return run(key, () => (windows.has(key) ? refreshTail(key, client, projectPath, chatId) : load(key, client, projectPath, chatId)));
}

export function prefetchChatPage(client: PageClient, projectPath: string, chatId: number) {
  const key = `${client.url}|${projectPath}#${chatId}`;
  const current = windows.get(key);
  if (busy.has(key) || (current && !current.loading && !current.error)) return;
  void run(key, () => load(key, client, projectPath, chatId));
}

export const peekChatPage = (key: string): ChatWindow | undefined => windows.get(key);

const WARM_PER_COMPUTER = 5;
const warmed = new Map<string, number>();
export type WarmChat = { projectPath: string; chatId: number; lastAt: number; lastId: number };

export async function warmChatPages(client: PageClient, chats: WarmChat[], limit: <T>(work: () => Promise<T>) => Promise<T> = (work) => work()) {
  if (!disk) return;
  const recent = [...chats].sort((a, b) => b.lastAt - a.lastAt).slice(0, WARM_PER_COMPUTER);
  for (const { projectPath, chatId, lastId } of recent) {
    const key = `${client.url}|${projectPath}#${chatId}`;
    const before = windows.get(key);
    if (warmed.get(key) === lastId || before?.messages.at(-1)?.id === lastId || listeners.has(key) || busy.has(key)) continue;
    const superseded = () => windows.get(key) !== before || listeners.has(key) || busy.has(key) || warmed.get(key) !== lastId;
    warmed.set(key, lastId);
    try {
      const kept = await disk.read(key);
      if (superseded()) continue;
      const cached = kept?.messages.at(-1)?.id === lastId;
      const page = cached ? kept : await limit(() => client.chatMessages(projectPath, chatId, { turns: TURNS }));
      if (!page || superseded()) continue;
      set(key, { ...page, loading: false }, false);
      if (!cached) await disk.write(key, page);
    } catch {
      if (warmed.get(key) === lastId) warmed.delete(key);
    }
  }
}

export function subscribeChatPage(key: string, listener: () => void) {
  let set = listeners.get(key);
  if (!set) listeners.set(key, (set = new Set()));
  set.add(listener);
  windows.retain(key);
  return () => {
    set!.delete(listener);
    if (!set!.size) listeners.delete(key);
    windows.release(key);
  };
}

export function useChatPage(
  client: PageClient | null | undefined,
  projectPath: string | null | undefined,
  chatId: number | null | undefined,
  changed?: unknown,
  reconnected?: number,
) {
  const key = client && projectPath && typeof chatId === "number" && chatId > 0 ? `${client.url}|${projectPath}#${chatId}` : null;
  const subscribe = useCallback((listener: () => void) => (key ? subscribeChatPage(key, listener) : () => {}), [key]);
  const page = useSyncExternalStore(subscribe, () => (key ? (windows.get(key) ?? EMPTY) : NONE));
  const saved = savedChange(changed);
  useEffect(() => {
    if (!key) return;
    void refreshChatPage(key, client!, projectPath!, chatId!);
  }, [key, client, projectPath, chatId, saved, reconnected]);
  const loadEarlier = useCallback(() => {
    if (!key) return Promise.resolve();
    const pending = earlierLoads.get(key);
    if (pending) return pending;
    const current = windows.get(key);
    const first = current?.messages[0];
    if (!current?.hasMore || !first) return Promise.resolve();
    const request = readPageWithRetry(client!, projectPath!, chatId!, { before: first.id, turns: TURNS }, 2)
      .then((earlier) => {
        const latest = windows.get(key);
        const next = prependChatPage(latest, first.id, earlier);
        if (next && next !== latest) set(key, next);
      })
      .finally(() => {
        earlierLoads.delete(key);
        settleTrim(key);
      });
    earlierLoads.set(key, request);
    return request;
  }, [key, client, projectPath, chatId]);
  const trim = useCallback((canTrim: () => boolean) => (key ? trimChatPage(key, canTrim) : undefined), [key]);
  const retry = useCallback(async () => {
    if (!key) return;
    let error: string | undefined;
    await run(
      key,
      async () => {
        await load(key, client!, projectPath!, chatId!);
        error = windows.get(key)?.error;
      },
      "retry",
    );
    return error;
  }, [key, client, projectPath, chatId]);
  return { ...page, loadEarlier, trim, retry };
}
