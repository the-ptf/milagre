import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRun } from "./agent-runs.mjs";
import type { AgentSession, ProviderUsage, QuestionRequest, UsageSnapshot } from "./model.ts";
import { themes } from "./themes/index.ts";
import type { TokenUsageDay, TokenUsageReport, TokenUsageTotals } from "./token-usage.ts";
import { newChatLink, widgetAccounts, widgetAnalytics, widgetSnapshot, widgetTheme, type WidgetSource } from "./widget-snapshot.ts";

const MINUTE = 60_000;
const NOW = 100 * MINUTE + 1234;

const chat = (id: number, extra: Partial<AgentSession> = {}): AgentSession => ({
  id,
  worktree_id: 1,
  agent_name: "claude",
  status: "Stopped",
  provider: "claude",
  title: `Chat ${id}`,
  summary: { count: 2, lastAt: id * MINUTE },
  ...extra,
});
const run = (extra: Partial<AgentRun> = {}): AgentRun => ({
  text: "secret reply text",
  model: "m",
  steps: [],
  approvals: [],
  questions: [],
  answered: {},
  ...extra,
});
const question = { requestId: "r", questions: [] } as unknown as QuestionRequest;

function source(extra: Partial<WidgetSource> = {}): WidgetSource {
  return {
    id: "host-a",
    name: "Studio",
    online: true,
    seenAt: NOW - 30_000,
    projects: [
      {
        path: "/code/app",
        name: "app",
        state: {
          worktrees: {
            1: { id: 1, project_id: 1, path: "/code/app", name: "main", diff: { added: 4, removed: 1 } },
            2: { id: 2, project_id: 1, path: "/wt/feature", name: "feature" },
          },
          sessions: {
            1: chat(1),
            2: chat(2, { worktree_id: 2 }),
            3: chat(3, { summary: { count: 1, lastAt: 3 * MINUTE, lastOutcome: "completed" } }),
            4: chat(4, { archived: true }),
          },
        },
        runs: { "/code/app#1": run({ startedAt: 90 * MINUTE }), "/code/app#2": run({ startedAt: 80 * MINUTE, questions: [question] }) },
      },
    ],
    ...extra,
  };
}

test("lists running Chats newest first and Chats that need you oldest first, with links that open them", () => {
  const snapshot = widgetSnapshot([source()], { now: NOW, hideTitles: false });
  assert.deepEqual(
    snapshot.running.map((item) => [item.title, item.status, item.branch, item.provider, item.since]),
    [["Chat 1", "running", "main", "Claude", 90 * MINUTE]],
  );
  assert.deepEqual(
    snapshot.needsYou.map((item) => [item.title, item.status, item.branch]),
    [["Chat 2", "needs-you", "feature"]],
  );
  assert.equal(snapshot.running[0]?.url, "milagre://chat?project=%2Fcode%2Fapp&id=1&computer=Studio");
  assert.deepEqual(snapshot.computers, [{ id: "host-a", name: "Studio", online: true, seenAt: 99 * MINUTE, running: 1, needsYou: 1 }]);
  assert.equal(snapshot.updatedAt, 100 * MINUTE);
});

test("a Worktree takes the status of its most urgent Chat and opens its newest one", () => {
  const snapshot = widgetSnapshot([source()], { now: NOW, hideTitles: false });
  const byBranch = Object.fromEntries(snapshot.worktrees.map((item) => [item.branch, item]));
  assert.equal(byBranch.main?.status, "running");
  assert.deepEqual([byBranch.main?.added, byBranch.main?.removed], [4, 1]);
  assert.equal(byBranch.main?.url, "milagre://chat?project=%2Fcode%2Fapp&id=1&computer=Studio");
  assert.equal(byBranch.feature?.status, "needs-you");
  assert.deepEqual(
    snapshot.worktrees.map((item) => item.branch),
    ["main", "feature"],
  );
});

test("a finished Chat marks its Worktree done, and an empty Worktree opens a new Chat in it", () => {
  const base = source();
  const project = base.projects[0]!;
  const snapshot = widgetSnapshot(
    [
      {
        ...base,
        projects: [
          {
            ...project,
            runs: {},
            state: { ...project.state, sessions: { 3: chat(3, { summary: { count: 1, lastAt: 3 * MINUTE, lastOutcome: "completed" } }) } },
          },
        ],
      },
    ],
    { now: NOW, hideTitles: false },
  );
  const byBranch = Object.fromEntries(snapshot.worktrees.map((item) => [item.branch, item]));
  assert.equal(byBranch.main?.status, "done");
  assert.equal(byBranch.feature?.status, "idle");
  assert.equal(byBranch.feature?.url, newChatLink({ computerId: "host-a", projectPath: "/code/app", worktreeId: 2 }));
  assert.equal(byBranch.feature?.url, "milagre://new-chat?computer=host-a&project=%2Fcode%2Fapp&worktree=2");
});

test("hiding titles leaves no Chat title in the snapshot, and no reply text is ever written", () => {
  const text = JSON.stringify(widgetSnapshot([source()], { now: NOW, hideTitles: true }));
  assert.doesNotMatch(text, /Chat \d/);
  assert.doesNotMatch(text, /secret reply text/);
  assert.match(text, /"hideTitles":true/);
});

test("an offline computer keeps its last state, and computers sort by their latest activity", () => {
  const quiet = { id: "host-b", name: "Laptop", online: false, seenAt: 10 * MINUTE, projects: [] };
  const snapshot = widgetSnapshot([quiet, source()], { now: NOW, hideTitles: false });
  assert.deepEqual(
    snapshot.computers.map((item) => [item.name, item.online, item.seenAt]),
    [
      ["Studio", true, 99 * MINUTE],
      ["Laptop", false, 10 * MINUTE],
    ],
  );
  assert.deepEqual(
    snapshot.projects.map((item) => [item.name, item.url]),
    [["app", "milagre://new-chat?computer=host-a&project=%2Fcode%2Fapp"]],
  );
});

const HOST_AHEAD = 10 * MINUTE;
const hostTime = (at: number) => new Date(at + HOST_AHEAD).toISOString();
function usage(provider: ProviderUsage["provider"], id: string, used: number[], extra: Partial<ProviderUsage> = {}): ProviderUsage {
  return {
    provider,
    status: "ok",
    account: { id, label: id, email: `${id}@example.com`, state: "ready" },
    windows: used.map((usedPercent, at) => ({
      id: String(at),
      label: "Session",
      shortLabel: "5h",
      usedPercent,
      resetsAt: new Date(NOW + (at + 1) * 60 * MINUTE).toISOString(),
    })),
    updatedAt: hostTime(NOW - 3 * MINUTE),
    ...extra,
  };
}
const usageOf = (...providers: ProviderUsage[]): UsageSnapshot => ({ generatedAt: hostTime(NOW), providers });

test("an account carries every limit with its tone and reset, read by the phone's clock even when the computer's is ahead", () => {
  const [account] = widgetAccounts("host-a", usageOf(usage("claude", "work", [81.6, 96])), { now: NOW });
  assert.deepEqual(account, {
    id: "host-a|claude|work",
    computerId: "host-a",
    provider: "claude",
    name: "Claude",
    label: "work",
    limits: [
      { label: "Session", used: 82, tone: "warning", resetsAt: NOW + 60 * MINUTE },
      { label: "Session", used: 96, tone: "critical", resetsAt: NOW + 120 * MINUTE },
    ],
    readAt: 97 * MINUTE,
    failed: false,
  });
});

test("accounts are ordered default ones with a limit, then others with one, then ones without, up to 24", () => {
  const main = (item: ProviderUsage) => ({ ...item, account: { ...item.account!, default: true as const } });
  const accounts = widgetAccounts(
    "host-a",
    usageOf(
      main(usage("grok", "grok", [], { status: "unavailable" })),
      usage("claude", "personal", [10]),
      main(usage("claude", "work", [20])),
      main(usage("codex", "main", [30])),
      usage("pi", "pi", [], { status: "unavailable" }),
      usage("kiro", "kiro", [], { status: "unavailable" }),
      main(usage("antigravity", "main", [50])),
    ),
    { now: NOW },
  );
  assert.deepEqual(
    accounts.map((account) => [account.id, account.limits.length]),
    [
      ["host-a|codex|main", 1],
      ["host-a|claude|work", 1],
      ["host-a|antigravity|main", 1],
      ["host-a|claude|personal", 1],
      ["host-a|grok|grok", 0],
      ["host-a|kiro|kiro", 0],
      ["host-a|pi|pi", 0],
    ],
  );
  const many = Array.from({ length: 30 }, (_, at) => usage("claude", `account-${at}`, [10]));
  assert.equal(widgetAccounts("host-a", usageOf(...many), { now: NOW }).length, 24);
});

test("a failed check keeps the account's last limits and their age, marked as failed", () => {
  const previous = widgetAccounts("host-a", usageOf(usage("claude", "work", [40])), { now: NOW });
  const failed = usage("claude", "work", [], { status: "error", updatedAt: hostTime(NOW + 30 * MINUTE) });
  const [account] = widgetAccounts("host-a", usageOf(failed), { now: NOW + 30 * MINUTE, previous });
  assert.deepEqual(account, { ...previous[0], failed: true });
  assert.deepEqual(widgetAccounts("host-a", usageOf(failed), { now: NOW })[0]?.limits, []);
  const unlimited = usage("claude", "work", [], { status: "unavailable" });
  assert.deepEqual(widgetAccounts("host-a", usageOf(unlimited), { now: NOW, previous })[0]?.limits, [], "a limit that is gone is not kept");
});

test("accounts are added to a version 1 snapshot without an email, and only for computers that have them", () => {
  const accounts = widgetAccounts("host-a", usageOf(usage("claude", "work", [40])), { now: NOW });
  const snapshot = widgetSnapshot([source({ accounts }), source({ id: "host-b" })], { now: NOW, hideTitles: false });
  assert.equal(snapshot.version, 1);
  assert.deepEqual(snapshot.accounts, accounts);
  assert.doesNotMatch(JSON.stringify(snapshot), /example\.com/);
});

const DAY = 24 * 60 * MINUTE;
const totals = (costUsd: number, output: number, cacheRead = 0): TokenUsageTotals => ({
  input: 0,
  cacheRead,
  cacheWrite: 0,
  output,
  reasoning: 0,
  requests: 1200,
  costUsd,
  cost: { input: 0, cacheRead: 0, cacheWrite: 0, output: costUsd },
  cacheSavingsUsd: 0,
  unpricedTokens: 0,
});
const calendar = (from: string, days: number, of: (at: number) => [costUsd: number, tokens: number]): TokenUsageDay[] =>
  Array.from({ length: days }, (_, at) => {
    const start = Date.parse(`${from}T00:00:00Z`) + at * DAY;
    const [costUsd, tokens] = of(at);
    return { key: new Date(start).toISOString().slice(0, 10), start, costUsd, tokens };
  });
const report = (extra: Partial<TokenUsageReport>) =>
  ({ calendar: [], totals: totals(0, 0), providers: [], models: [], ...extra }) as unknown as TokenUsageReport;

test("a computer's analytics say what its Usage page does: the week's total and agents, and a shade for each of 90 days", () => {
  const analytics = widgetAnalytics(
    "host-a",
    report({
      totals: { ...totals(2312, 0, 49_000_000), input: 1_000_000 },
      calendar: calendar("2026-09-17", 90, (at) => (at === 86 ? [559, 9] : at % 2 ? [at, at] : [0, 0])),
      providers: [
        { provider: "codex", totals: totals(42, 1) },
        { provider: "claude", totals: totals(2270, 1) },
      ],
      models: ["claude-opus-5-5", "claude-fable-5-2", "gpt-6.2-sol", "gpt-6.3-astra"].map((model, at) => ({
        provider: "claude",
        model,
        priced: at !== 1,
        totals: totals(100 - at, 1),
      })),
    }),
    NOW,
  );
  const { cost, tokens } = analytics;
  assert.equal(cost.total, "$2,312");
  assert.equal(analytics.readAt, 100 * MINUTE);
  assert.deepEqual(cost.details, ["50M tokens", "1.2k requests", "98% from cache"]);
  assert.deepEqual(
    cost.agents.map(({ provider, value, share }) => [provider, value, Math.round(share * 100)]),
    [
      ["claude", "$2,270", 98],
      ["codex", "$42.00", 2],
    ],
  );
  assert.deepEqual(cost.quarter, { total: "$2,584", active: "46 active days", busiest: "Dec 12 ($559)" });
  assert.deepEqual(
    cost.models.map(({ name, value }) => `${name} ${value}`),
    ["claude-opus-5-5 $100", "claude-fable-5-2 Unpriced", "gpt-6.2-sol $98.00"],
  );
  assert.equal(cost.weeks.length, 14);
  assert.deepEqual(cost.weeks[0], { month: "Sep", levels: [-1, -1, -1, 0, 1, 0, 1] });
  assert.equal(cost.weeks.flatMap((week) => week.levels).filter((level) => level >= 0).length, 90);
  assert.deepEqual([tokens.total, tokens.unit, tokens.details[0]], ["50M", "tokens", "$2,312"]);
  assert.equal(tokens.models[1]?.value, "1");
  assert.deepEqual(widgetSnapshot([source({ analytics }), source({ id: "host-b" })], { now: NOW, hideTitles: false }).analytics, [analytics]);
});

test("analytics count tokens when no price is known, and two months that start side by side name only the second", () => {
  const { cost, tokens } = widgetAnalytics("host-a", report({ totals: totals(0, 3_000_000), calendar: calendar("2026-09-27", 10, () => [0, 300_000]) }), NOW);
  assert.deepEqual(cost, tokens);
  assert.deepEqual([cost.total, cost.unit, cost.quarter.total, cost.details], ["3M", "tokens", "3M tokens", ["1.2k requests", "0% from cache"]]);
  assert.deepEqual(
    cost.weeks.map((week) => week.month),
    [undefined, undefined, "Oct"],
  );
  assert.deepEqual(widgetAnalytics("host-a", report({}), NOW).cost.agents, []);
});

test("the snapshot carries the phone's theme as plain hex colors a widget can read, for every theme and a custom one", () => {
  const custom = { light: { background: "#fff8f0", text: "#2a1a10", accent: "#c2410c" }, dark: { background: "#1a1210", text: "#f5e6dc", accent: "#fb923c" } };
  const all = [...themes.map((theme) => ({ colorTheme: theme.id, customTheme: null })), { colorTheme: "custom" as const, customTheme: custom }];
  for (const choice of all) {
    const theme = widgetTheme({ mode: "system", ...choice });
    for (const color of [...Object.values(theme.light), ...Object.values(theme.dark)]) assert.match(color, /^#[0-9a-f]{6}$/i, choice.colorTheme);
  }
  const theme = widgetTheme({ mode: "dark", colorTheme: "custom", customTheme: custom });
  assert.deepEqual([theme.mode, theme.light.page, theme.dark.page], ["dark", "#fff8f0", "#1a1210"]);
  assert.deepEqual(widgetSnapshot([], { now: NOW, hideTitles: false, theme }).theme, theme);
  assert.equal("theme" in widgetSnapshot([], { now: NOW, hideTitles: false }), false);
});
