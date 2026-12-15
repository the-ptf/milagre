import type { UsageSnapshot } from "@milagre/shared/model";
import { usageIsFresh } from "@milagre/shared/usage";
import { widgetAccounts, type WidgetAccount } from "@milagre/shared/widget-snapshot";

const ASK_EVERY = 5 * 60_000;
const CHECK_AFTER = 15 * 60_000;

type UsageClient = { call<T>(method: string, args?: unknown[]): Promise<T> };
type Saved = Record<string, WidgetAccount[]>;
export type WidgetUsageDeps = {
  clientFor: (hostId: string) => UsageClient | null;
  known: () => string[];
  now: () => number;
  disk: { read(): Promise<Saved | null>; write(saved: Saved): void };
};

/** Each computer's account limits for the Accounts widget, kept on disk so a launch without that computer still has its last reading. */
export function createWidgetUsage({ clientFor, known, now, disk }: WidgetUsageDeps) {
  let accounts: Saved = {};
  const asked = new Map<string, number>();
  const loaded = disk.read().then(
    (saved) => {
      accounts = { ...saved, ...accounts };
    },
    () => {},
  );
  function keep(hostId: string, usage: UsageSnapshot) {
    const saved = new Set([...known(), hostId]);
    const next = { ...accounts, [hostId]: widgetAccounts(hostId, usage, { now: now(), previous: accounts[hostId] }) };
    accounts = Object.fromEntries(Object.entries(next).filter(([id]) => saved.has(id)));
    disk.write(accounts);
  }
  async function ask(hostId: string) {
    const client = clientFor(hostId);
    if (!client || now() - (asked.get(hostId) ?? -Infinity) < ASK_EVERY) return false;
    asked.set(hostId, now());
    try {
      const cached = await client.call<UsageSnapshot>("usage:accounts:cached");
      keep(hostId, cached);
      if (!usageIsFresh(cached, CHECK_AFTER)) keep(hostId, await client.call<UsageSnapshot>("usage:accounts:read"));
    } catch {}
    return true;
  }
  return {
    loaded,
    accounts: (hostId: string) => accounts[hostId],
    /** Asks these computers for their saved numbers, at most every five minutes, and for new ones once those are a quarter of an hour old. */
    refresh: async (hostIds: readonly string[]) => (await Promise.all(hostIds.map(ask))).some(Boolean),
  };
}
