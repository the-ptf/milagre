import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { UsageSnapshot } from "@milagre/shared/model";
import * as logos from "@milagre/shared/provider-logos";
import type { TokenUsageReport } from "@milagre/shared/token-usage";
import { createWidgetAnalytics, createWidgetUsage } from "./widget-usage.ts";

const MINUTE = 60_000;
const START = 1_000 * MINUTE;

function computer() {
  const clock = { now: START };
  const asked: string[] = [];
  const saved: Record<string, unknown>[] = [];
  const host = { used: 20, checkedAt: START, online: true };
  const snapshot = (): UsageSnapshot => ({
    generatedAt: new Date(clock.now).toISOString(),
    providers: [
      {
        provider: "claude",
        status: "ok",
        account: { id: "work", label: "Work", state: "ready" },
        windows: [{ id: "week", label: "Week", shortLabel: "7d", usedPercent: host.used, resetsAt: null }],
        updatedAt: new Date(host.checkedAt).toISOString(),
        checkedAt: new Date(host.checkedAt).toISOString(),
      },
    ],
  });
  const client = {
    call: async <T>(method: string) => {
      asked.push(method);
      if (!host.online) throw new Error("offline");
      if (method === "usage:accounts:read") host.checkedAt = clock.now;
      return snapshot() as T;
    },
  };
  return { clock, asked, saved, host, client };
}

const used = (usage: ReturnType<typeof createWidgetUsage>, id = "host-a") => usage.of(id)?.[0]?.limits[0]?.used;

test("a computer is asked for saved numbers at most every five minutes, and for new ones only once those are old", async () => {
  const { clock, asked, saved, host, client } = computer();
  const usage = createWidgetUsage({
    clientFor: () => client,
    known: () => ["host-a"],
    now: () => clock.now,
    disk: { read: async () => null, write: (value) => saved.push(value) },
  });
  assert.equal(await usage.refresh(["host-a"]), true);
  assert.equal(await usage.refresh(["host-a"]), false);
  assert.deepEqual(asked, ["usage:accounts:cached"]);
  assert.equal(used(usage), 20);
  clock.now += 16 * MINUTE;
  host.used = 60;
  await usage.refresh(["host-a"]);
  assert.deepEqual(asked.slice(1), ["usage:accounts:cached", "usage:accounts:read"]);
  assert.equal(used(usage), 60);
  assert.equal(usage.of("host-a")?.[0]?.readAt, clock.now);
  assert.deepEqual(saved.at(-1), { "host-a": usage.of("host-a") });
});

test("a computer that doesn't answer keeps its last reading across launches, and a removed computer's is dropped", async () => {
  const { clock, saved, host, client } = computer();
  const deps = { clientFor: () => client, known: () => ["host-a", "host-b"], now: () => clock.now };
  const first = createWidgetUsage({ ...deps, disk: { read: async () => null, write: (value) => saved.push(value) } });
  await first.refresh(["host-a", "host-b"]);
  host.online = false;
  clock.now += 60 * MINUTE;
  const disk = { read: async () => saved.at(-1) as never, write: (value: object) => saved.push(value as never) };
  const next = createWidgetUsage({ ...deps, known: () => ["host-a"], disk });
  await next.loaded;
  await next.refresh(["host-a"]);
  assert.equal(next.of("host-a")?.[0]?.readAt, START);
  host.online = true;
  clock.now += 5 * MINUTE;
  await next.refresh(["host-a"]);
  assert.deepEqual(Object.keys(saved.at(-1)!), ["host-a"]);
});

test("token usage is kept only from a finished scan, so a number from before it never counts as read now", async () => {
  const clock = { now: START };
  const asked: unknown[][] = [];
  const counts = { input: 0, cacheRead: 0, cacheWrite: 0, output: 5, reasoning: 0 };
  const totals = (costUsd: number) => ({
    ...counts,
    requests: 1,
    costUsd,
    cost: { input: 0, cacheRead: 0, cacheWrite: 0, output: costUsd },
    cacheSavingsUsd: 0,
    unpricedTokens: 0,
  });
  const report = (costUsd: number, refreshing: boolean) =>
    ({
      refreshing,
      totals: totals(costUsd),
      calendar: [{ key: "2026-12-14", start: START, tokens: 5, costUsd }],
      providers: [],
      models: [],
    }) as unknown as TokenUsageReport;
  const answers = [report(1, true), report(1, true), report(9, false)];
  const usage = createWidgetAnalytics({
    clientFor: () => ({
      call: async <T>(method: string, args?: unknown[]) => {
        asked.push([method, ...(args ?? [])]);
        return answers.shift() as T;
      },
    }),
    known: () => ["host-a"],
    now: () => clock.now,
    timeZone: "Europe/Lisbon",
    wait: async (ms) => {
      assert.equal(usage.of("host-a"), undefined);
      clock.now += ms * 60;
    },
    disk: { read: async () => null, write: () => {} },
  });
  assert.equal(await usage.refresh(["host-a"]), true);
  assert.deepEqual(asked[0], ["token-usage:read", { range: "7d", timeZone: "Europe/Lisbon" }]);
  assert.deepEqual([asked.length, usage.of("host-a")?.cost.total, usage.of("host-a")?.readAt], [3, "$9.00", clock.now]);
});

test("the widget draws the same provider marks as the app", () => {
  const swift = readFileSync(new URL("../modules/live-activity/widget/ProviderLogo.swift", import.meta.url), "utf8");
  const { CODEX_LOGO, CLAUDE_LOGO, ANTIGRAVITY_LOGO, KIRO_LOGO, GROK_LOGO, OPENCODE_LOGO, PI_LOGO } = logos;
  for (const { d } of [CODEX_LOGO, CLAUDE_LOGO, ANTIGRAVITY_LOGO, KIRO_LOGO, GROK_LOGO, OPENCODE_LOGO, PI_LOGO]) assert.ok(swift.includes(`"${d}"`), d);
  for (const { d, fill, blur } of ANTIGRAVITY_LOGO.blobs) assert.ok(swift.includes(`("${d}", "${fill}", ${blur})`), d);
  for (const { color, offset } of CODEX_LOGO.stops) assert.ok(swift.includes(`Gradient.Stop(color: Ink.hex("${color}"), location: ${offset})`), color);
});
