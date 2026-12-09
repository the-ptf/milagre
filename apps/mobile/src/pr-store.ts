import { useCallback, useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { PullRequestDetail, PullRequestDetailResult, PullRequestWriteResult } from "@milagre/shared/pull-request-review";
import type { Client } from "./client";
import { pullRequestDetailDisk, rememberDetail } from "./pull-request-disk";

// One PR's detail, shared by every page of the PR sheet and the iPad panel, so going from the overview

type Entry = { pr: PullRequestDetail | null; error: string; loading: boolean; verified?: boolean; account?: string | null };

const details = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();
const inflight = new Map<string, Promise<void>>();
const generations = new Map<string, number>();
const readAt = new Map<string, number>();
const POLL_MS = 30000;
const EMPTY: Entry = { pr: null, error: "", loading: true };

const prKey = (client: Client, cwd: string, number: number) => `${client.url}|${cwd}#${number}`;
const HEAD_BOUND = new Set(["pr:merge", "pr:submit-review"]);
const UNCHECKED = "Couldn't check this PR with GitHub. Try again in a moment.";
const MOVED = "This PR has new commits since you opened it. Look them over, then try again.";

function emit(key: string) {
  for (const listener of listeners.get(key) ?? []) listener();
}

function subscribe(key: string, listener: () => void) {
  let set = listeners.get(key);
  if (!set) listeners.set(key, (set = new Set()));
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

let saved: { key: string; pr: PullRequestDetail; account?: string | null }[] = [];
let saving: ReturnType<typeof setTimeout> | undefined;
const accounts = new Map<string, string | null>();
const computerOf = (key: string) => key.slice(0, key.indexOf("|"));
void pullRequestDetailDisk.read().then((entries) => {
  const fresh = saved;
  saved = [...fresh, ...entries.filter((entry) => !fresh.some((now) => now.key === entry.key))].slice(0, 20);
  for (const { key, pr, account } of entries) {
    const current = details.get(key);
    if (current?.pr) continue;
    const computer = computerOf(key);
    if (accounts.has(computer) && accounts.get(computer) !== account) continue;
    details.set(key, { error: "", loading: false, ...current, pr, account });
    emit(key);
  }
});

/** Notes the GitHub sign-in a computer read a detail with; another one than its copies were read with drops them. */
function signedInAs(key: string, account: string | null | undefined) {
  if (account === undefined) return;
  const computer = computerOf(key);
  const before = accounts.has(computer) ? accounts.get(computer) : details.get(key)?.account;
  accounts.set(computer, account);
  if (before === undefined || before === account) return;
  const prefix = `${computer}|`;
  saved = saved.filter((entry) => !entry.key.startsWith(prefix));
  pullRequestDetailDisk.write(saved);
  for (const [other, entry] of details) {
    if (!other.startsWith(prefix) || !entry.pr) continue;
    details.set(other, { pr: null, error: "", loading: entry.loading });
    readAt.delete(other);
    emit(other);
  }
}

function setEntry(key: string, entry: Entry) {
  details.set(key, entry);
  emit(key);
  const next = entry.pr ? rememberDetail(saved, key, entry.pr, entry.account) : saved.filter((kept) => kept.key !== key);
  if (!next || (!entry.pr && next.length === saved.length)) return;
  saved = next;
  clearTimeout(saving);
  saving = setTimeout(() => pullRequestDetailDisk.write(saved), 1000);
}

const bump = (key: string) => generations.set(key, (generations.get(key) ?? 0) + 1);

/** A copy GitHub never confirmed goes when GitHub refuses the read; one it did stays through a passing failure. */
const refused = (before: Entry, error: string): Entry => (before.verified ? { ...before, error, loading: false } : { pr: null, error, loading: false });

function loadDetail(client: Client, cwd: string, number: number, fresh = false) {
  const key = prKey(client, cwd, number);
  const running = inflight.get(key);
  if (running && !fresh) return running;
  const generation = generations.get(key) ?? 0;
  const task = (async () => {
    const current = details.get(key) ?? EMPTY;
    if (!current.pr) setEntry(key, { ...current, loading: true });
    let next: Entry;
    try {
      let result = await client.call<PullRequestDetailResult>("pr:detail", [{ cwd, number, fresh: Boolean(current.pr) }]);
      if (result.ok && result.held && (generations.get(key) ?? 0) === generation) {
        signedInAs(key, result.account);
        setEntry(key, { pr: result.pr, error: "", loading: false, account: result.account });
        result = await client.call<PullRequestDetailResult>("pr:detail", [{ cwd, number, fresh: true }]);
      }
      if (result.ok) signedInAs(key, result.account);
      const before = details.get(key) ?? current;
      next = result.ok ? { pr: result.pr, error: "", loading: false, verified: !result.held, account: result.account } : refused(before, result.message);
    } catch (error) {
      const before = details.get(key) ?? current;
      next = { ...before, error: error instanceof Error ? error.message : String(error), loading: false };
    }
    if (!next.error) readAt.set(key, Date.now());
    if ((generations.get(key) ?? 0) !== generation) return;
    const shown = details.get(key);
    if (shown && !shown.loading && shown.error === next.error && shown.verified === next.verified && JSON.stringify(shown.pr) === JSON.stringify(next.pr))
      return;
    setEntry(key, next);
  })();
  inflight.set(key, task);
  void task.finally(() => {
    if (inflight.get(key) === task) inflight.delete(key);
  });
  return task;
}

/** Starts a PR's read when a finger lands on its row, so the page it opens has it or has it on the way. */
export function prefetchDetail(client: Client | null | undefined, cwd: string, number: number) {
  if (!client || Date.now() - (readAt.get(prKey(client, cwd, number)) ?? 0) < POLL_MS - 5000) return;
  void loadDetail(client, cwd, number);
}

export function patchDetail(client: Client, cwd: string, number: number, change: (pr: PullRequestDetail) => PullRequestDetail) {
  const key = prKey(client, cwd, number);
  const current = details.get(key);
  if (current?.pr) setEntry(key, { ...current, pr: change(current.pr) });
}

export async function writePr(
  client: Client,
  cwd: string,
  number: number,
  method: string,
  request: Record<string, unknown>,
  optimistic?: (pr: PullRequestDetail) => PullRequestDetail,
): Promise<PullRequestWriteResult> {
  const key = prKey(client, cwd, number);
  const shown = details.get(key);
  const seen = shown?.pr?.headRefOid;
  if (shown?.pr && !shown.verified) {
    await loadDetail(client, cwd, number, true);
    const checked = details.get(key);
    if (!checked?.verified) return { ok: false, message: UNCHECKED };
    if (checked.pr?.headRefOid !== seen) return { ok: false, message: MOVED };
  }
  const bound = HEAD_BOUND.has(method) && seen && !request.disableAuto ? { head: seen } : {};
  bump(key);
  const before = details.get(key)?.pr;
  if (optimistic) patchDetail(client, cwd, number, optimistic);
  const patched = details.get(key)?.pr;
  let result: PullRequestWriteResult;
  try {
    result = await client.call<PullRequestWriteResult>(method, [{ cwd, number, ...bound, ...request }]);
  } catch (error) {
    result = { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
  const current = details.get(key);
  if (!result.ok && optimistic && before && current && current.pr === patched) setEntry(key, { ...current, pr: before });
  bump(key);
  await loadDetail(client, cwd, number, true);
  return result;
}

export function usePrDetail(client: Client | null, cwd: string | undefined, number: number, active = true) {
  const key = client && cwd ? prKey(client, cwd, number) : "";
  const entry = useSyncExternalStore(
    useCallback((listener) => (key ? subscribe(key, listener) : () => {}), [key]),
    () => (key ? (details.get(key) ?? EMPTY) : EMPTY),
  );
  useEffect(() => {
    if (!client || !cwd || !active || !Number.isSafeInteger(number)) return;
    const refresh = () => {
      if (AppState.currentState !== "active") return;
      if (Date.now() - (readAt.get(prKey(client, cwd, number)) ?? 0) < POLL_MS - 5000) return;
      void loadDetail(client, cwd, number);
    };
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    const subscription = AppState.addEventListener("change", refresh);
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [client, cwd, number, active]);
  const refresh = useCallback(() => {
    if (client && cwd) void loadDetail(client, cwd, number);
  }, [client, cwd, number]);
  return { ...entry, refresh };
}
