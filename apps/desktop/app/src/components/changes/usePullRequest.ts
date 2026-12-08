import { useCallback, useEffect, useRef, useState } from "react";
import type { PullRequestDetail, PullRequestWriteResult } from "@milagre/shared/pull-request-review";
import type { MilagreBridge } from "../../electron";
import type { PullRequest } from "@milagre/shared/model";
import { pollWhileActive } from "../useWorktreePullRequests";
import { computerOfBridge } from "../../lib/computer-bridge";

export type PrState = { status: "idle" | "loading" } | { status: "error"; message: string } | { status: "ready"; pr: PullRequestDetail };

type PrBridge = MilagreBridge["pr"];

export function useBranchPullRequests({ paths, active, bridge }: { paths: string[]; active: boolean; bridge: MilagreBridge }) {
  const [found, setFound] = useState<Record<string, PullRequest | null>>({});
  const key = paths.join("\n");
  const lastRead = useRef(0);
  useEffect(() => {
    if (!active || !key) return;
    let current = true;
    const read = () => {
      lastRead.current = Date.now();
      const list = key.split("\n");
      void Promise.all(list.map((path) => bridge.readPullRequest(path).catch(() => null))).then((prs) => {
        if (current) setFound(Object.fromEntries(list.map((path, index) => [path, prs[index] ?? null])));
      });
    };
    read();
    const stop = pollWhileActive(read, () => lastRead.current);
    return () => {
      current = false;
      stop();
    };
  }, [active, key, bridge]);
  return found;
}

export function useLocalChanges({ cwd, active, bridge }: { cwd: string | undefined; active: boolean; bridge: MilagreBridge }) {
  const [count, setCount] = useState<{ cwd: string; count: number } | null>(null);
  const lastRead = useRef(0);
  const read = useRef<() => Promise<void>>(async () => {});
  read.current = async () => {
    if (!cwd) return;
    lastRead.current = Date.now();
    try {
      const result = await bridge.git.diffFiles({ cwd, mode: "uncommitted" });
      setCount({ cwd, count: result.isRepo ? result.files.length : 0 });
    } catch {}
  };
  useEffect(() => {
    if (!active || !cwd) return;
    void read.current();
    return pollWhileActive(
      () => void read.current(),
      () => lastRead.current,
    );
  }, [active, cwd]);
  const refresh = useCallback(() => void read.current(), []);
  return { count: count && count.cwd === cwd ? count.count : 0, refresh };
}

const lastDetail = new Map<string, PullRequestDetail>();
type Change = (pr: PullRequestDetail) => PullRequestDetail;
const readDetail = new Map<string, PullRequestDetail>();
const pendingWrites = new Map<string, Set<Change>>();
const withPending = (key: string, pr: PullRequestDetail) => [...(pendingWrites.get(key) ?? [])].reduce((next, change) => change(next), pr);
const readAt = new Map<string, number>();
const prefetching = new Set<string>();
const FRESH_MS = 10_000;
const UNVERIFIED = "Checking this PR with GitHub. Try again in a moment.";

const DETAILS_KEY = "milagre.pullRequestDetails.v2";
const SAVED_DETAILS = 20;
const SAVED_DETAIL_SIZE = 300_000;
const savedText = new Map<string, string>();
const detailKey = (key: string) => `${DETAILS_KEY}:${encodeURIComponent(key)}`;

function savedOrder(): string[] {
  try {
    const order = JSON.parse(globalThis.localStorage?.getItem(DETAILS_KEY) ?? "[]");
    return Array.isArray(order) ? order.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

type Saved = { account: string | null | undefined; pr: PullRequestDetail };
const accountOf = new Map<string, string | null | undefined>();
const computerAccount = new Map<string, string | null>();
const computerOfDetail = (key: string) => key.slice(0, key.indexOf("\0"));

function saveDetail(key: string, pr: PullRequestDetail) {
  try {
    const storage = globalThis.localStorage;
    const text = JSON.stringify({ account: accountOf.get(key), pr } satisfies Saved);
    if (!storage || text.length > SAVED_DETAIL_SIZE || savedText.get(key) === text) return;
    storage.setItem(detailKey(key), text);
    savedText.set(key, text);
    const order = [key, ...savedOrder().filter((saved) => saved !== key)];
    for (const dropped of order.splice(SAVED_DETAILS)) {
      storage.removeItem(detailKey(dropped));
      savedText.delete(dropped);
    }
    storage.setItem(DETAILS_KEY, JSON.stringify(order));
  } catch {}
}

/** Drops a PR's copy, shown and saved. */
function forget(key: string) {
  for (const kept of [lastDetail, readDetail, readAt, accountOf, savedText]) kept.delete(key);
  try {
    globalThis.localStorage?.removeItem(detailKey(key));
  } catch {}
}

function known(key: string | null): PullRequestDetail | undefined {
  if (!key) return undefined;
  const shown = lastDetail.get(key);
  if (shown) return shown;
  try {
    const text = globalThis.localStorage?.getItem(detailKey(key));
    if (!text) return undefined;
    const saved = JSON.parse(text) as Saved;
    const computer = computerOfDetail(key);
    if (!saved?.pr || (computerAccount.has(computer) && computerAccount.get(computer) !== saved.account)) return void forget(key);
    savedText.set(key, text);
    accountOf.set(key, saved.account);
    lastDetail.set(key, saved.pr);
    return saved.pr;
  } catch {
    return undefined;
  }
}

/** Notes the GitHub sign-in a computer read a detail with; another one than its copies were read with drops them. */
function signedInAs(key: string, account: string | null | undefined) {
  if (account === undefined) return;
  const computer = computerOfDetail(key);
  const before = computerAccount.has(computer) ? computerAccount.get(computer) : accountOf.get(key);
  computerAccount.set(computer, account);
  if (before === undefined || before === account) return;
  const prefix = `${computer}\0`;
  for (const other of new Set([...lastDetail.keys(), ...savedOrder()])) if (other.startsWith(prefix)) forget(other);
}

function remember(key: string, pr: PullRequestDetail, held = false, account?: string | null) {
  signedInAs(key, account);
  accountOf.set(key, account);
  if (!held) readAt.set(key, Date.now());
  readDetail.set(key, pr);
  saveDetail(key, pr);
  const shown = withPending(key, pr);
  lastDetail.set(key, shown);
  return shown;
}

/** Reads a PR's detail ahead of the click a resting pointer or focus suggests, so its panel opens on it. */
export function prefetchPullRequest({ cwd, number, bridge }: { cwd: string | undefined; number: number | undefined; bridge: MilagreBridge }) {
  const key = cwd && number ? `${computerOfBridge(bridge)}\0${cwd}\0${number}` : null;
  if (!key || prefetching.has(key) || Date.now() - (readAt.get(key) ?? 0) < FRESH_MS) return;
  prefetching.add(key);
  void (async () => {
    try {
      const result = await bridge.pr.detail({ cwd: cwd!, number: number! });
      if (!result.ok) return;
      remember(key, result.pr, result.held, result.account);
      if (!result.held) return;
      const fresh = await bridge.pr.detail({ cwd: cwd!, number: number!, fresh: true });
      if (fresh.ok) remember(key, fresh.pr, false, fresh.account);
    } catch {
    } finally {
      prefetching.delete(key);
    }
  })();
}

export function usePullRequest({
  cwd,
  number,
  active,
  bridge,
}: {
  cwd: string | undefined;
  number: number | undefined;
  active: boolean;
  bridge: MilagreBridge;
}) {
  const key = cwd && number ? `${computerOfBridge(bridge)}\0${cwd}\0${number}` : null;
  const shownState = (key: string | null): PrState => {
    const pr = known(key);
    return pr ? { status: "ready", pr } : { status: "idle" };
  };
  const [snapshot, setSnapshot] = useState<{ key: string | null; state: PrState }>(() => ({ key, state: shownState(key) }));
  const state: PrState = snapshot.key === key ? snapshot.state : shownState(key);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const request = useRef({ cwd, number, bridge, key });
  request.current = { cwd, number, bridge, key };
  const generation = useRef(0);
  const lastRead = useRef(0);

  const refresh = useCallback(async () => {
    const { cwd, number, bridge, key } = request.current;
    if (!cwd || !number || !key) return;
    const refused = (key: string, message: string) => {
      if (readAt.has(key) && lastDetail.has(key)) return;
      forget(key);
      setSnapshot({ key, state: { status: "error", message } });
    };
    const current = ++generation.current;
    lastRead.current = Date.now();
    setSnapshot((previous) => {
      if (previous.key === key && previous.state.status === "ready") return previous;
      const pr = known(key);
      return { key, state: pr ? { status: "ready", pr } : { status: "loading" } };
    });
    try {
      let result = await bridge.pr.detail({ cwd, number, fresh: known(key) !== undefined });
      if (current !== generation.current) return;
      if (result.ok && result.held) {
        setSnapshot({ key, state: { status: "ready", pr: remember(key, result.pr, true, result.account) } });
        result = await bridge.pr.detail({ cwd, number, fresh: true });
        if (current !== generation.current) return;
      }
      if (result.ok) setSnapshot({ key, state: { status: "ready", pr: remember(key, result.pr, false, result.account) } });
      else refused(key, result.message);
    } catch (error) {
      if (current === generation.current && !lastDetail.has(key))
        setSnapshot({ key, state: { status: "error", message: error instanceof Error ? error.message : "Couldn't read the PR." } });
    }
  }, []);

  useEffect(() => {
    setWriteError(null);
    if (!active || !key) return;
    const read = readAt.get(key) ?? 0;
    if (Date.now() - read >= FRESH_MS) void refresh();
    else lastRead.current = read;
    return pollWhileActive(
      () => void refresh(),
      () => lastRead.current,
    );
  }, [active, key, refresh]);

  const write = useCallback(
    async (
      label: string,
      run: (pr: PrBridge, cwd: string, number: number) => Promise<PullRequestWriteResult>,
      optimistic?: (pr: PullRequestDetail) => PullRequestDetail,
    ) => {
      const { cwd, number, bridge, key } = request.current;
      if (!cwd || !number || !key) return { ok: false as const, message: "This Chat has no PR." };
      if (!readAt.has(key)) {
        setWriteError(UNVERIFIED);
        return { ok: false as const, message: UNVERIFIED };
      }
      setWriteError(null);
      setBusy(label);
      const show = () => {
        const pr = withPending(key, readDetail.get(key)!);
        lastDetail.set(key, pr);
        if (request.current.key === key) setSnapshot({ key, state: { status: "ready", pr } });
      };
      const entry: Change | undefined = optimistic && readDetail.has(key) ? (pr) => optimistic(pr) : undefined;
      if (entry) {
        pendingWrites.set(key, (pendingWrites.get(key) ?? new Set()).add(entry));
        show();
      }
      let result: PullRequestWriteResult;
      try {
        result = await run(bridge.pr, cwd, number);
      } catch (error) {
        result = { ok: false, message: error instanceof Error ? error.message : "GitHub didn't answer." };
      }
      if (entry) {
        pendingWrites.get(key)?.delete(entry);
        if (result.ok) readDetail.set(key, entry(readDetail.get(key)!));
        else show();
      }
      if (!result.ok) setWriteError(result.message);
      setBusy(null);
      void refresh();
      return result;
    },
    [refresh],
  );

  return {
    state,
    pr: state.status === "ready" ? state.pr : null,
    verified: key !== null && readAt.has(key),
    refresh,
    write,
    writeError,
    clearError: () => setWriteError(null),
    busy,
  };
}

export type PullRequestReview = ReturnType<typeof usePullRequest>;
