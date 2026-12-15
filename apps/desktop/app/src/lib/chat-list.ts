import { chatSummary } from "@milagre/shared/chat-summary";
import type { AgentSession, ChatMessage, LinkChatSession } from "../model";
import { comparePins, isListedChat } from "@milagre/shared/chats";
export { chatTitle, fullChatTitle, pinOrderAt } from "@milagre/shared/chats";

export function isChatListed(session: AgentSession | LinkChatSession, sessionMessages: readonly ChatMessage[], waiting: boolean): boolean {
  return isListedChat(session, chatSummary(session, sessionMessages).count, waiting);
}

export type ChatMark = "question" | "waiting" | "delegated" | "running" | "interrupted" | "background" | "unread" | "idle";

export function chatMark({
  asking = false,
  waiting,
  delegated = false,
  running,
  interrupted = false,
  background = false,
  unread,
}: {
  asking?: boolean;
  waiting: boolean;
  delegated?: boolean;
  running: boolean;
  interrupted?: boolean;
  background?: boolean;
  unread: boolean;
}): ChatMark {
  if (asking) return "question";
  if (waiting) return "waiting";
  if (delegated) return "delegated";
  if (running) return "running";
  if (interrupted) return "interrupted";
  if (background) return "background";
  if (unread) return "unread";
  return "idle";
}

export type ChatOrder = "created" | "recent" | "free";

export const CHAT_ORDERS: { id: ChatOrder; label: string }[] = [
  { id: "created", label: "Newest Chat first" },
  { id: "recent", label: "Latest message first" },
  { id: "free", label: "Free" },
];

/**
 * Free order: this device's rank for each Chat it has moved, by chat key (`${scope}#${id}`); higher shows first. One map for
 * every scope, so List, By Project and Tree all read the same order.
 */
export type FreeOrder = Readonly<Record<string, number>>;

/** Spacing between ranks when a Chat goes past either end of a list, or when a list is spread out again. */
export const FREE_STEP = 1000;

/**
 * A Chat's place in Free order. One the user never moved ranks by when it started, so Free begins as Newest Chat first and
 * a new Chat still arrives on top; a Chat with no messages yet ranks as starting now.
 */
export function freeRank(saved: FreeOrder, key: string, started: { firstAt?: number; lastAt?: number } | undefined, now = Date.now()): number {
  const own = Object.hasOwn(saved, key) ? saved[key] : undefined;
  return own ?? started?.firstAt ?? started?.lastAt ?? now;
}

/**
 * The ranks to save when a Chat is dropped at `index` of `list` (the shown order, without the dropped Chat): one rank
 * between its new neighbours, or, when they leave no room, the whole list spread out again around it.
 */
export function freeDrop(list: readonly { key: string; rank: number }[], index: number, key: string): Record<string, number> {
  const above = list[index - 1]?.rank;
  const below = list[index]?.rank;
  const rank = above === undefined ? (below === undefined ? 0 : below + FREE_STEP) : below === undefined ? above - FREE_STEP : (above + below) / 2;
  if ((above === undefined || rank < above) && (below === undefined || rank > below)) return { [key]: rank };
  const placed = [...list.slice(0, index).map((item) => item.key), key, ...list.slice(index).map((item) => item.key)];
  const top = list[0]?.rank ?? 0;
  return Object.fromEntries(placed.map((item, at) => [item, top - at * FREE_STEP]));
}

/** The order a list is in: a ChatOrder, or Free order with the ranks this device saved. */
export type ChatOrdering = ChatOrder | FreeOrder;

const NO_RANKS: FreeOrder = Object.freeze({});

/** The saved ranks when `order` is Free order, else null. */
export function freeRanks(order: ChatOrdering): FreeOrder | null {
  return typeof order === "object" ? order : order === "free" ? NO_RANKS : null;
}

type Orderable = { session: Pick<AgentSession, "id" | "pinned" | "pin_order" | "summary">; sessionMessages: readonly ChatMessage[] };

/** `scope`: the key a Free order rank is saved under (`${scope}#${id}`). */
export function orderChats<T extends Orderable>(chats: T[], order: ChatOrdering, scope = "", now = Date.now()): T[] {
  const ranks = freeRanks(order);
  const key = (chat: T) => {
    const summary = chatSummary(chat.session, chat.sessionMessages);
    if (ranks) return freeRank(ranks, `${scope}#${chat.session.id}`, summary, now);
    return order === "recent" ? (summary.lastId ?? 0) : (summary.firstId ?? Number.MAX_SAFE_INTEGER);
  };
  const started = (chat: T) => chatSummary(chat.session, chat.sessionMessages).firstId ?? 0;
  return [...chats].sort((a, b) => comparePins(a.session, b.session) || key(b) - key(a) || started(b) - started(a));
}

export type DropZone = "before" | "after" | "on";
/** `move`: a Chat dropped among unpinned Chats in Free order takes that place, leaving the pins if it was one. */
export type DropIntent = "reorder" | "pin" | "unpin" | "move" | "link" | "none" | { invalid: "same-worktree" | "linked" };

export function dropIntent(
  source: { pinned?: boolean; worktree?: string },
  target: { pinned?: boolean; worktree?: string } | null,
  zone: DropZone,
  linked = false,
  free = false,
): DropIntent {
  if (!target) return source.pinned ? "none" : "pin";
  if (zone === "on") {
    if (source.worktree && source.worktree === target.worktree) return { invalid: "same-worktree" };
    return linked ? { invalid: "linked" } : "link";
  }
  if (target.pinned) return source.pinned ? "reorder" : "pin";
  if (free) return "move";
  return source.pinned ? "unpin" : "none";
}

export function formatLineCount(count: number): string {
  if (count < 1000) return String(count);
  if (count < 1_000_000) return `${trimDecimal(count / 1000)}k`;
  return `${trimDecimal(count / 1_000_000)}m`;
}

function trimDecimal(value: number) {
  return value < 10 ? value.toFixed(1).replace(/\.0$/, "") : String(Math.round(value));
}

export function folderName(path: string): string {
  return (
    path
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .pop() || path
  );
}
