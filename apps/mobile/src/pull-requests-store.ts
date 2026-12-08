import type { SavedHost } from "./hosts-store";
import { mergePullRequestLists, type PullRequestList, type PullRequestListState, type PullRequestRow } from "@milagre/shared/pull-request-list";

type PullRequestsClient = { call: <T>(method: string, args: unknown[]) => Promise<T> };
/** A computer to read, in the order the list prefers its copy of a PR: the connected computer first. */
export type PullRequestsHost = { hostId: string; client: PullRequestsClient | null; online: boolean; saved?: SavedHost };
export type PullRequestsDisk = {
  read: (host: PullRequestsHost, state: PullRequestListState) => Promise<PullRequestList | null>;
  write: (host: PullRequestsHost, state: PullRequestListState, list: PullRequestList) => void;
};
const SAVED_ITEMS = 300;

type Entry = { list: PullRequestList | null; offline: boolean; older: boolean; failure: string; state: PullRequestListState | null };

export type PullRequestsView = {
  rows: PullRequestRow[];
  reading: boolean;
  loaded: boolean;
  error: string;
  older: boolean;
  hasMore: boolean;
  /** Counts reads that settled and pages that landed, so a list whose end is in view asks for more again. */
  settled: number;
};

const refused = (failure: unknown) => /not available from mobile|unknown (command|method)|no handler/i.test((failure as Error)?.message ?? "");
const message = (failure: unknown) => (failure instanceof Error && failure.message ? failure.message : "Could not read pull requests.");
const isList = (value: unknown): value is PullRequestList => !!value && typeof value === "object" && Array.isArray((value as PullRequestList).items);

/**
 * Every computer's `pull-requests:list`, kept across visits to the page. A computer that fails keeps its last answer,
 * marked offline; one whose Milagre has no such command is left out.
 */
export function createPullRequestsStore(disk?: PullRequestsDisk) {
  const entries = new Map<string, Entry>();
  const latest = new Map<string, number>();
  const listeners = new Set<() => void>();
  const paging = new Set<string>();
  const landed = new Set<string>();
  let reading = 0;
  let settled = 0;
  let serial = 0;
  let version = 0;
  const emit = () => {
    version++;
    for (const listener of listeners) listener();
  };

  async function readHost(host: PullRequestsHost, state: PullRequestListState, force: boolean) {
    const ticket = ++serial;
    latest.set(host.hostId, ticket);
    const slot = `${host.hostId}|${state}`;
    landed.delete(slot);
    if (disk && entries.get(host.hostId)?.state !== state) {
      void disk.read(host, state).then((saved) => {
        if (!saved || !isList(saved) || landed.has(slot) || latest.get(host.hostId) !== ticket) return;
        const now = entries.get(host.hostId);
        if (now?.state === state && now.list) return;
        entries.set(host.hostId, { list: saved, offline: !host.client || !host.online, older: false, failure: "", state });
        emit();
      });
    }
    const before = entries.get(host.hostId);
    if (!host.client || !host.online) {
      if (before && !before.offline) {
        entries.set(host.hostId, { ...before, offline: true });
        emit();
      }
      return;
    }
    let next: Entry;
    let read = false;
    try {
      const list = await host.client.call<PullRequestList>("pull-requests:list", [{ state, force }]);
      next = { list: isList(list) ? list : null, offline: false, older: false, failure: "", state };
      read = true;
    } catch (failure) {
      const now = entries.get(host.hostId);
      next = refused(failure)
        ? { list: null, offline: false, older: true, failure: "", state }
        : { list: now?.state === state ? now.list : null, offline: true, older: false, failure: message(failure), state };
    }
    if (latest.get(host.hostId) !== ticket) return;
    landed.add(slot);
    entries.set(host.hostId, next);
    if (read && next.list) save(host, state, next.list);
    emit();
  }

  function save(host: PullRequestsHost, state: PullRequestListState, list: PullRequestList) {
    if (!disk) return;
    const trimmed = list.items.length > SAVED_ITEMS;
    disk.write(host, state, trimmed ? { ...list, items: list.items.slice(0, SAVED_ITEMS), hasMore: true } : list);
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    version: () => version,
    async read(hosts: readonly PullRequestsHost[], state: PullRequestListState, force = false) {
      reading++;
      emit();
      try {
        await Promise.all(hosts.map((host) => readHost(host, state, force)));
      } finally {
        reading--;
        settled++;
        emit();
      }
    },
    async more(hosts: readonly PullRequestsHost[], state: PullRequestListState) {
      const targets = hosts.filter((host) => {
        const entry = entries.get(host.hostId);
        return host.client && host.online && entry?.state === state && entry.list?.hasMore && !paging.has(`${host.hostId}|${state}`);
      });
      if (!targets.length) return;
      for (const host of targets) paging.add(`${host.hostId}|${state}`);
      reading++;
      emit();
      try {
        await Promise.all(
          targets.map(async (host) => {
            const slot = `${host.hostId}|${state}`;
            const ticket = latest.get(host.hostId);
            try {
              const list = await host.client!.call<PullRequestList>("pull-requests:list", [{ state, more: true }]);
              const entry = entries.get(host.hostId);
              if (!isList(list) || entry?.state !== state || latest.get(host.hostId) !== ticket) return;
              entries.set(host.hostId, { ...entry, list, offline: false, failure: "" });
              save(host, state, list);
              settled++;
              emit();
            } catch {
            } finally {
              paging.delete(slot);
            }
          }),
        );
      } finally {
        reading--;
        emit();
      }
    },
    view(hostIds: readonly string[], state: PullRequestListState): PullRequestsView {
      const known = hostIds.map((hostId) => ({ hostId, entry: entries.get(hostId) }));
      const rows = mergePullRequestLists(
        known.map(({ hostId, entry }) => ({ computerId: hostId, list: entry?.state === state ? entry.list : null, offline: entry?.offline })),
      );
      const listError = known.flatMap(({ entry }) => (entry && !entry.offline ? (entry.list?.errors ?? []) : []))[0];
      const failure = rows.length ? "" : (known.find(({ entry }) => entry?.failure)?.entry?.failure ?? "");
      return {
        rows,
        reading: reading > 0,
        loaded: !hostIds.length || known.some(({ entry }) => entry?.state === state),
        error: listError ?? failure,
        hasMore: known.some(({ entry }) => entry?.state === state && !!entry.list?.hasMore),
        older: hostIds.length > 0 && known.every(({ entry }) => entry?.older),
        settled,
      };
    },
  };
}
