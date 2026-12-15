import type { UsageSnapshot } from "@milagre/shared/model";
import type { TokenUsageReport } from "@milagre/shared/token-usage";
import { usageIsFresh } from "@milagre/shared/usage";
import { widgetAccounts, widgetAnalytics, type WidgetAccount, type WidgetAnalytics } from "@milagre/shared/widget-snapshot";

const ASK_EVERY = 5 * 60_000;
const CHECK_AFTER = 15 * 60_000;
const SCAN_POLL = 2500;
const SCAN_TRIES = 20;

type UsageClient = { call<T>(method: string, args?: unknown[]): Promise<T> };
type Saved<T> = Record<string, T>;
export type WidgetUsageDeps<T> = {
  clientFor: (hostId: string) => UsageClient | null;
  known: () => string[];
  now: () => number;
  disk: { read(): Promise<Saved<T> | null>; write(saved: Saved<T>): void };
};
type Keep<T> = (make: (previous?: T) => T) => void;

/** One reading per computer for a widget, kept on disk so a launch without that computer still has its last one. */
function createReadings<T>({ clientFor, known, now, disk }: WidgetUsageDeps<T>, read: (hostId: string, client: UsageClient, keep: Keep<T>) => Promise<void>) {
  let readings: Saved<T> = {};
  const asked = new Map<string, number>();
  const loaded = disk.read().then(
    (saved) => {
      readings = { ...saved, ...readings };
    },
    () => {},
  );
  function keep(hostId: string, make: (previous?: T) => T) {
    const saved = new Set([...known(), hostId]);
    const next = { ...readings, [hostId]: make(readings[hostId]) };
    readings = Object.fromEntries(Object.entries(next).filter(([id]) => saved.has(id)));
    disk.write(readings);
  }
  async function ask(hostId: string) {
    const client = clientFor(hostId);
    if (!client || now() - (asked.get(hostId) ?? -Infinity) < ASK_EVERY) return false;
    asked.set(hostId, now());
    await read(hostId, client, (make) => keep(hostId, make)).catch(() => {});
    return true;
  }
  return {
    loaded,
    of: (hostId: string): T | undefined => readings[hostId],
    /** Asks these computers, at most every five minutes each. */
    refresh: async (hostIds: readonly string[]) => (await Promise.all(hostIds.map(ask))).some(Boolean),
  };
}

/** Each computer's account limits for the Accounts widget: its saved numbers, and new ones once those are a quarter of an hour old. */
export function createWidgetUsage(deps: WidgetUsageDeps<WidgetAccount[]>) {
  return createReadings(deps, async (hostId, client, keep) => {
    const take = (usage: UsageSnapshot) => keep((previous) => widgetAccounts(hostId, usage, { now: deps.now(), previous }));
    const cached = await client.call<UsageSnapshot>("usage:accounts:cached");
    take(cached);
    if (!usageIsFresh(cached, CHECK_AFTER)) take(await client.call<UsageSnapshot>("usage:accounts:read"));
  });
}

/** Each computer's token usage for the Analytics widget. A report read during a scan can be hours old, so only a finished one is kept. */
export function createWidgetAnalytics({
  wait,
  timeZone,
  ...deps
}: WidgetUsageDeps<WidgetAnalytics> & { wait: (ms: number) => Promise<void>; timeZone: string }) {
  return createReadings(deps, async (hostId, client, keep) => {
    for (let tries = 0; tries < SCAN_TRIES; tries++) {
      const report = await client.call<TokenUsageReport>("token-usage:read", [{ range: "7d", timeZone }]);
      if (!report.refreshing) return keep(() => widgetAnalytics(hostId, report, deps.now()));
      await wait(SCAN_POLL);
    }
  });
}
