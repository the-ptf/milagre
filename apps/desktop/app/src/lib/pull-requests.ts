import { useSyncExternalStore } from "react";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import { ipcErrorMessage } from "@milagre/shared/result";
import {
  PULL_REQUEST_FILTER_CHOICES,
  PULL_REQUEST_FILTER_DEFAULTS,
  PULL_REQUEST_SORTS,
  mergePullRequestLists,
  type PullRequestFilters,
  type PullRequestList,
  type PullRequestListState,
  type PullRequestRow,
  type PullRequestSort,
} from "@milagre/shared/pull-request-list";
import type { ComputersSnapshot, ComputerState } from "../electron.d.ts";
import { bridgeFor } from "./computer-bridge.ts";
import { computersSnapshot, subscribeComputers } from "./computers-store.ts";
import { preferenceStorage as localStorage } from "./preference-storage.ts";

const PULL_REQUESTS_POLL_MS = 5 * 60_000;
const SAVED_LISTS_KEY = "milagre.pullRequests.lists.v1";
const SAVED_ROWS = 300;

type ComputerPullRequests = { list: PullRequestList | null; error: string | null; reading: boolean; unsupported: boolean; more?: boolean };
export type PullRequestsSnapshot = {
  rows: PullRequestRow[];
  loading: boolean;
  reading: boolean;
  hasMore: boolean;
  loadingMore: boolean;
  /** Pages that got further, so a list whose end is in view asks for more again even when a page adds no new rows. */
  pagesRead: number;
  errors: string[];
  state: PullRequestListState;
  byComputer: Readonly<Record<string, ComputerPullRequests>>;
};

const NOT_READ: ComputerPullRequests = { list: null, error: null, reading: false, unsupported: false };

type SavedLists = Partial<Record<PullRequestListState, Record<string, PullRequestList>>>;

function readSavedLists(): SavedLists {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(SAVED_LISTS_KEY) ?? "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch {
    return {};
  }
}

function saveList(state: PullRequestListState, computerId: string, list: PullRequestList) {
  try {
    const saved = readSavedLists();
    saved[state] = { ...saved[state], [computerId]: { ...list, items: list.items.slice(0, SAVED_ROWS) } };
    globalThis.localStorage?.setItem(SAVED_LISTS_KEY, JSON.stringify(saved));
  } catch {}
}

const savedEntry = (state: PullRequestListState, computerId: string): ComputerPullRequests => {
  const list = readSavedLists()[state]?.[computerId];
  return list && Array.isArray(list.items) ? { ...NOT_READ, list } : NOT_READ;
};
const OLDER_HOST = /not available|unknown (command|method)|no handler/i;
const AWAY: ReadonlySet<ComputerState | "local"> = new Set(["offline", "refused"]);

let byComputer: Record<string, ComputerPullRequests> = {};
let listState: PullRequestListState = "open";
let pagesRead = 0;
let snapshot: PullRequestsSnapshot = {
  rows: [],
  loading: false,
  reading: false,
  hasMore: false,
  loadingMore: false,
  pagesRead,
  errors: [],
  state: listState,
  byComputer,
};
const listeners = new Set<() => void>();
const latestRead = new Map<string, number>();
const tracked = new Map<string, ComputerState | "local">();
const pushes = new Map<string, () => void>();
let stopComputers: (() => void) | undefined;
let poll: ReturnType<typeof setInterval> | undefined;

const firstLine = (text: string) =>
  text
    .split("\n")
    .find((line) => line.trim())
    ?.trim() ?? text.trim();
const order = () => [LOCAL_COMPUTER, ...[...tracked.keys()].filter((id) => id !== LOCAL_COMPUTER)];

function merge(): PullRequestsSnapshot {
  const ids = order().filter((id) => byComputer[id]);
  const reads = ids.map((id) => [id, byComputer[id]!] as const);
  const rows = mergePullRequestLists(
    reads.map(([computerId, entry]) => ({ computerId, list: entry.list, offline: AWAY.has(tracked.get(computerId) ?? "local") })),
  );
  return {
    rows,
    loading: rows.length === 0 && reads.some(([, entry]) => entry.reading && !entry.list),
    reading: reads.some(([, entry]) => entry.reading),
    hasMore: reads.some(([id, entry]) => entry.list?.hasMore === true && !AWAY.has(tracked.get(id) ?? "local")),
    loadingMore: reads.some(([, entry]) => entry.more === true),
    pagesRead,
    errors: reads.flatMap(([, entry]) => [...(entry.error ? [entry.error] : []), ...(entry.list?.errors ?? [])]).map(firstLine),
    state: listState,
    byComputer: Object.fromEntries(reads),
  };
}

function publish(computerId: string, next: ComputerPullRequests | null) {
  if (next) byComputer = { ...byComputer, [computerId]: next };
  else {
    const { [computerId]: _gone, ...rest } = byComputer;
    byComputer = rest;
  }
  snapshot = merge();
  for (const listener of listeners) listener();
}

function read(computerId: string, { force = false, more = false }: { force?: boolean; more?: boolean } = {}) {
  const id = (latestRead.get(computerId) ?? 0) + 1;
  latestRead.set(computerId, id);
  const state = listState;
  const current = () => latestRead.get(computerId) === id && tracked.has(computerId) && listState === state;
  publish(computerId, { ...(byComputer[computerId] ?? NOT_READ), ...(more ? { more: true } : { reading: true }) });
  void settle(
    computerId,
    current,
    Promise.resolve().then(() => bridgeFor(computerId).listPullRequests({ state, ...(force ? { force: true } : {}), ...(more ? { more: true } : {}) })),
    more,
  );
}

async function settle(computerId: string, current: () => boolean, request: Promise<PullRequestList>, more = false) {
  try {
    const list = await request;
    if (!current()) return;
    if (more && (list.pages ?? 0) > (byComputer[computerId]?.list?.pages ?? 0)) pagesRead++;
    publish(computerId, { list, error: null, reading: false, unsupported: false });
    saveList(listState, computerId, list);
  } catch (failure) {
    if (!current()) return;
    const message = ipcErrorMessage(failure);
    if (OLDER_HOST.test(message)) publish(computerId, { ...NOT_READ, unsupported: true });
    else publish(computerId, { ...(byComputer[computerId] ?? NOT_READ), error: message, reading: false, more: false });
  }
}

function readable(computerId: string) {
  const state = tracked.get(computerId);
  return state !== undefined && !AWAY.has(state) && byComputer[computerId]?.unsupported !== true;
}

/** Reads every computer again; `force` waits for GitHub instead of the hosts' last read. */
export function refreshPullRequests({ force = false }: { force?: boolean } = {}) {
  for (const id of tracked.keys()) if (readable(id)) read(id, { force });
}

/** The next page of merged, closed or all PRs from every computer that has more. */
export function loadMorePullRequests() {
  for (const id of tracked.keys()) {
    const entry = byComputer[id];
    if (readable(id) && entry?.list?.hasMore && !entry.more && !entry.reading) read(id, { more: true });
  }
}

/** The PR state the hosts read (open, merged, closed or all); the other filters apply here. */
export function setPullRequestListState(next: PullRequestListState) {
  if (next === listState) return;
  listState = next;
  byComputer = Object.fromEntries(Object.entries(byComputer).map(([id, entry]) => [id, { ...entry, list: savedEntry(next, id).list, more: false }]));
  snapshot = merge();
  for (const listener of listeners) listener();
  for (const id of tracked.keys()) if (readable(id)) read(id);
}

function listenForChanges(computerId: string) {
  pushes.get(computerId)?.();
  const off = bridgeFor(computerId).onPullRequestListChanged?.((change) => {
    if (change?.state === listState && readable(computerId)) read(computerId);
  });
  if (off) pushes.set(computerId, off);
}

function track(computerId: string, state: ComputerState | "local") {
  const before = tracked.get(computerId);
  tracked.set(computerId, state);
  if (before === undefined) {
    listenForChanges(computerId);
    if (!byComputer[computerId]?.list) publish(computerId, savedEntry(listState, computerId));
    if (!AWAY.has(state)) read(computerId);
    else publish(computerId, byComputer[computerId] ?? NOT_READ);
  } else if (state === "online" && before !== "online") read(computerId);
  else if (AWAY.has(state) !== AWAY.has(before)) publish(computerId, byComputer[computerId] ?? NOT_READ);
}

function untrack(computerId: string) {
  tracked.delete(computerId);
  pushes.get(computerId)?.();
  pushes.delete(computerId);
  latestRead.set(computerId, (latestRead.get(computerId) ?? 0) + 1);
  if (byComputer[computerId]) publish(computerId, null);
}

function followComputers(next: ComputersSnapshot | null | undefined) {
  if (!next || !Array.isArray(next.computers)) return;
  const on = new Map(next.computers.filter((computer) => computer.state !== "off").map((computer) => [computer.id, computer.state] as const));
  for (const id of Array.from(tracked.keys())) if (id !== LOCAL_COMPUTER && !on.has(id)) untrack(id);
  for (const [id, state] of on) track(id, state);
}

export const pullRequestsSnapshot = () => snapshot;

/** The first listener starts the reads and the minute's poll; the last one to leave stops both, keeping the data. */
export function subscribePullRequests(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    track(LOCAL_COMPUTER, "local");
    stopComputers = subscribeComputers(() => followComputers(computersSnapshot()));
    followComputers(computersSnapshot());
    poll = setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) refreshPullRequests();
    }, PULL_REQUESTS_POLL_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stopComputers?.();
    stopComputers = undefined;
    clearInterval(poll);
    poll = undefined;
    for (const id of Array.from(tracked.keys())) {
      tracked.delete(id);
      latestRead.set(id, (latestRead.get(id) ?? 0) + 1);
    }
    for (const off of pushes.values()) off();
    pushes.clear();
    byComputer = Object.fromEntries(Object.entries(byComputer).map(([id, entry]) => [id, { ...entry, reading: false, more: false }]));
    snapshot = merge();
  };
}

export function usePullRequests(): PullRequestsSnapshot {
  return useSyncExternalStore(subscribePullRequests, pullRequestsSnapshot);
}

export type PullRequestPrefs = { sort: PullRequestSort; filters: PullRequestFilters; computer: string };

const PREFS_KEY = "milagre.pullRequests";
const PULL_REQUEST_PREFS_DEFAULTS: PullRequestPrefs = { sort: "updated", filters: { ...PULL_REQUEST_FILTER_DEFAULTS }, computer: "all" };

function oneOf<T extends string>(value: unknown, choices: readonly { id: T }[], fallback: T): T {
  return choices.some((choice) => choice.id === value) ? (value as T) : fallback;
}
const textOrNull = (value: unknown) => (typeof value === "string" && value ? value : null);

/** The saved sort, filters and computer; anything unknown or missing falls back to its default. */
export function parsePullRequestPrefs(raw: string | null): PullRequestPrefs {
  let saved: Partial<{ sort: unknown; filters: Record<string, unknown>; computer: unknown }> = {};
  try {
    saved = raw ? (JSON.parse(raw) ?? {}) : {};
  } catch {}
  const filters = saved.filters && typeof saved.filters === "object" ? saved.filters : {};
  const defaults = PULL_REQUEST_FILTER_DEFAULTS;
  return {
    sort: oneOf(saved.sort, PULL_REQUEST_SORTS, "updated"),
    computer: typeof saved.computer === "string" && saved.computer ? saved.computer : "all",
    filters: {
      state: oneOf(filters.state, PULL_REQUEST_FILTER_CHOICES.state, defaults.state),
      involvement: oneOf(filters.involvement, PULL_REQUEST_FILTER_CHOICES.involvement, defaults.involvement),
      author: textOrNull(filters.author),
      label: textOrNull(filters.label),
      draft: oneOf(filters.draft, PULL_REQUEST_FILTER_CHOICES.draft, defaults.draft),
      review: oneOf(filters.review, PULL_REQUEST_FILTER_CHOICES.review, defaults.review),
      checks: oneOf(filters.checks, PULL_REQUEST_FILTER_CHOICES.checks, defaults.checks),
      chat: oneOf(filters.chat, PULL_REQUEST_FILTER_CHOICES.chat, defaults.chat),
      project: textOrNull(filters.project),
    },
  };
}

export function readPullRequestPrefs(): PullRequestPrefs {
  try {
    return parsePullRequestPrefs(localStorage.getItem(PREFS_KEY));
  } catch {
    return PULL_REQUEST_PREFS_DEFAULTS;
  }
}

export function savePullRequestPrefs(prefs: PullRequestPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}
