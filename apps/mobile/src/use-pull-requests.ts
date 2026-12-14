import { latestReviewSources, type ReviewCounts, type ReviewCountMap } from "@milagre/shared/pr-review";
import { useState, useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useFocusEffect } from "expo-router";
import type { PullRequestListState, PullRequestRow } from "@milagre/shared/pull-request-list";
import { allComputers, useComputerViews } from "./all-computers";
import { onPullRequestListChanged } from "./pr-status";
import { pullRequestListDisk } from "./pull-request-disk";
import { createPullRequestsStore, type PullRequestsHost } from "./pull-requests-store";
import { useSession } from "./session";

const store = createPullRequestsStore(pullRequestListDisk);
const FALLBACK_EVERY = 5 * 60 * 1000;

let listedRows: readonly PullRequestRow[] = [];
const listedListeners = new Set<() => void>();
const subscribeListed = (listener: () => void) => {
  listedListeners.add(listener);
  return () => void listedListeners.delete(listener);
};

/** Keeps the rows the Pull requests page shows, so a PR's page can find its stack and the Chats on it. */
export function showListedPullRequests(rows: readonly PullRequestRow[]) {
  if (rows === listedRows) return;
  listedRows = rows;
  for (const listener of listedListeners) listener();
}

export function useListedPullRequests() {
  return useSyncExternalStore(subscribeListed, () => listedRows);
}

/**
 * Every computer's open (or merged, closed, all) PRs as one list, the connected computer's copy first. Read when the
 * page shows, whenever the connected computer says a list changed, and every five minutes for the other computers;
 * `refresh` asks the computers to skip their cache.
 */
export function usePullRequests(state: PullRequestListState, reviews = false) {
  const session = useSession();
  const views = useComputerViews();
  const current = session.client?.url;
  const computers = useMemo(() => {
    const listed = views.map((view) => ({ hostId: view.hostId, name: view.name, online: view.state !== "offline" }));
    const here = listed.find((entry) => entry.hostId === current);
    const others = listed.filter((entry) => entry.hostId !== current);
    return current ? [{ hostId: current, name: here?.name || session.hostName || "Computer", online: true }, ...others] : others;
  }, [views, current, session.hostName]);
  const hosts = useRef<PullRequestsHost[]>([]);
  useEffect(() => {
    hosts.current = computers.map((computer) => ({
      hostId: computer.hostId,
      online: computer.online,
      client: computer.hostId === current ? session.client : allComputers.clientFor(computer.hostId),
      saved: session.hosts.find((saved) => saved.id === computer.hostId),
    }));
  }, [computers, current, session.client, session.hosts]);
  const ids = computers.map((computer) => computer.hostId).join("\n");
  const [counts, setCounts] = useState(new Map<string, ReviewCounts & { source: string }>());
  const generation = useRef(0);
  const read = useCallback(
    async (force: boolean) => {
      const run = ++generation.current;
      const refreshCounts = async () => {
        if (!reviews) return;
        const entries = await Promise.all(
          hosts.current
            .filter((h) => h.online && h.client)
            .map(async (h) => [h.hostId, await h.client!.call<ReviewCountMap>("pr-reviews:counts", []).catch(() => null)] as const),
        );
        if (run === generation.current) setCounts(latestReviewSources(entries));
      };
      await Promise.all([store.read(hosts.current, state, force), refreshCounts()]);
    },
    [state, reviews],
  );
  useFocusEffect(
    useCallback(() => {
      if (!ids) return;
      void read(false);
      const stop = session.client ? onPullRequestListChanged(session.client, () => void read(false)) : undefined;
      const timer = setInterval(() => void read(false), FALLBACK_EVERY);
      return () => {
        stop?.();
        clearInterval(timer);
        generation.current++;
      };
    }, [read, ids, session.client]),
  );
  const version = useSyncExternalStore(store.subscribe, store.version);
  const view = useMemo(
    () => store.view(ids ? ids.split("\n") : [], state),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version changes exactly when an answer lands.
    [version, ids, state],
  );
  const names = useMemo(() => new Map(computers.map((computer) => [computer.hostId, computer.name])), [computers]);
  return {
    ...view,
    counts: reviews ? counts : null,
    names,
    computers: computers.length,
    more: () => store.more(hosts.current, state),
    refresh: () => read(true),
  };
}
