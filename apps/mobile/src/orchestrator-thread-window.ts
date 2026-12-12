import type { OrchestratorMessage, OrchestratorTask } from "@milagre/shared/orchestrator";
import { askedAfter, openChoice, type ThreadRow } from "@milagre/shared/orchestrator-thread";
import type { BoardItem } from "./orchestrator-board.ts";

/** Rows the thread mounts when it opens, and how many more each scroll to its top adds. */
export const THREAD_PAGE = 30;

/** One row of the thread with everything it draws from, so a row whose inputs didn't change skips rendering. */
export type ThreadEntry = {
  row: ThreadRow;
  /** The message before a message row, which decides the gap between turns. */
  before: OrchestratorMessage | undefined;
  task: OrchestratorTask | undefined;
  item: BoardItem | undefined;
  /** On a reply about several tasks, their board items. */
  mentioned: readonly BoardItem[];
  /** Who wrote the message a message row replies to. */
  quoted: OrchestratorMessage["role"] | undefined;
  /** A folded run of starts: the tasks it started. */
  started: readonly OrchestratorTask[];
  /** Whether nothing was sent after this message, so the choices of a reply that asks are still offered. */
  open: boolean;
  /** Tasks whose question Angelo asks before starting follows this row. */
  asks: readonly OrchestratorTask[];
};

const NONE: readonly never[] = [];
const rowMessages = (row: ThreadRow) => (row.type === "message" ? [row.message] : row.type === "time" ? NONE : row.messages);

export function threadEntries(
  rows: readonly ThreadRow[],
  messages: readonly OrchestratorMessage[],
  tasks: readonly OrchestratorTask[],
  byTask: ReadonlyMap<string, BoardItem>,
): ThreadEntry[] {
  const previousOf = new Map(messages.map((entry, at) => [entry.id, messages[at - 1]]));
  const roles = new Map(messages.map((entry) => [entry.id, entry.role]));
  const taskOf = new Map(tasks.map((task) => [task.id, task]));
  const choice = openChoice(messages);
  const asked = askedAfter(rows, tasks);
  return rows.map((row) => {
    const message = row.type === "message" ? row.message : undefined;
    const mentioned = message?.role === "bot" && message.taskIds?.length ? message.taskIds.flatMap((id) => byTask.get(id) ?? []) : NONE;
    const started = row.type === "started" ? row.messages.flatMap((entry) => (entry.taskId ? (taskOf.get(entry.taskId) ?? []) : [])) : NONE;
    return {
      row,
      before: message ? previousOf.get(message.id) : undefined,
      task: message?.taskId ? taskOf.get(message.taskId) : undefined,
      item: message?.taskId ? byTask.get(message.taskId) : undefined,
      mentioned,
      quoted: message?.replyTo ? roles.get(message.replyTo.id) : undefined,
      started,
      open: message?.id === choice,
      asks: asked.get(row.key)?.flatMap((id) => taskOf.get(id) ?? []) ?? NONE,
    };
  });
}

const sameList = <T>(a: readonly T[], b: readonly T[]) => a === b || (a.length === b.length && a.every((entry, at) => entry === b[at]));

function sameRow(a: ThreadRow, b: ThreadRow) {
  if (a.key !== b.key || a.type !== b.type) return false;
  if (a.type === "time" && b.type === "time") return a.label === b.label;
  if (a.type === "message" && b.type === "message") return a.message === b.message;
  if (a.type === "call" && b.type === "call") return a.call === b.call && sameList(a.messages, b.messages);
  return sameList(rowMessages(a), rowMessages(b));
}

export function sameEntry(a: ThreadEntry, b: ThreadEntry) {
  return (
    sameRow(a.row, b.row) &&
    a.before === b.before &&
    a.task === b.task &&
    a.item === b.item &&
    a.quoted === b.quoted &&
    a.open === b.open &&
    sameList(a.mentioned, b.mentioned) &&
    sameList(a.started, b.started) &&
    sameList(a.asks, b.asks)
  );
}

/** The index of the row that shows a message, -1 when no row does. */
export function entryOf(entries: readonly ThreadEntry[], messageId: string) {
  return entries.findIndex((entry) => rowMessages(entry.row).some((message) => message.id === messageId));
}

export type WindowFirst = { key: string; index: number };

/** The mounted rows starting at `index`, remembered by that row's key. */
export function windowAt(entries: readonly ThreadEntry[], index: number): WindowFirst | null {
  const entry = entries[index];
  return entry ? { key: entry.row.key, index } : null;
}

/**
 * Where the mounted rows start: at the row the thread was told to start from (`first`), else the last `THREAD_PAGE`
 * rows. A row that left the thread (the host keeps its newest messages) starts it where that row was.
 */
export function windowStart(entries: readonly ThreadEntry[], first: WindowFirst | null) {
  if (!first) return Math.max(0, entries.length - THREAD_PAGE);
  const at = entries.findIndex((entry) => entry.row.key === first.key);
  return at >= 0 ? at : Math.max(0, Math.min(first.index, entries.length - 1));
}
