import type { AgentRuns } from "./agent-runs.mjs";
import { chatKey } from "./agent-runs.mjs";
import { chatLink } from "./chat-link.mjs";
import { chatTitle, isListedChat } from "./chats.mjs";
import type { AgentSession, CoordinatorState, ModelProvider, UsageSnapshot } from "./model.ts";
import { PROVIDERS, providerName } from "./providers.mjs";
import { resolvePalette, type CustomTheme, type Scheme, type ThemeChoice } from "./themes/index.ts";
import {
  TOKEN_USAGE_PROVIDERS,
  TOKEN_USAGE_PROVIDER_COLORS,
  cacheHitRate,
  calendarLevels,
  calendarSummary,
  calendarWeeks,
  formatMetric,
  formatTokenCount,
  formatUsd,
  metricOf,
  tokenTotal,
  type TokenUsageMetric,
  type TokenUsageReport,
} from "./token-usage.ts";
import { usageTone, type UsageTone } from "./usage.ts";

export type WidgetStatus = "running" | "needs-you" | "done" | "failed" | "idle";

export type WidgetComputer = { id: string; name: string; online: boolean; seenAt: number; running: number; needsYou: number };

export type WidgetChat = {
  id: string;
  computerId: string;
  project: string;
  branch: string;
  title: string;
  provider: string;
  status: WidgetStatus;
  since: number;
  url: string;
};

export type WidgetWorktree = {
  id: string;
  computerId: string;
  project: string;
  branch: string;
  status: WidgetStatus;
  added: number;
  removed: number;
  lastAt: number;
  url: string;
};

export type WidgetProject = { id: string; computerId: string; name: string; lastAt: number; url: string };

/** An account's usage limits as last read. `resetsAt` ends a limit's reading, and `failed` marks one the last check couldn't confirm. */
export type WidgetAccount = {
  id: string;
  computerId: string;
  provider: string;
  name: string;
  label: string;
  limits: { label: string; used: number; tone: UsageTone; resetsAt: number | null }[];
  readAt: number;
  failed: boolean;
};

export type WidgetFigures = {
  total: string;
  unit?: string;
  details: string[];
  agents: { provider: ModelProvider; name: string; color: string; value: string; share: number }[];
  /** Columns of seven days, Monday first, each a shade from 0 to 5; -1 is a day before the first one or after today. */
  weeks: { month?: string; levels: number[] }[];
  quarter: { total: string; active: string; busiest?: string };
  models: { provider: ModelProvider; name: string; value: string }[];
};
/** A computer's token usage as the Analytics widget draws it: the past 7 days and each of the past 90. `cost` counts tokens when no price is known. */
export type WidgetAnalytics = { computerId: string; readAt: number; cost: WidgetFigures; tokens: WidgetFigures };

const THEME_COLORS = ["page", "field", "ink", "ink2", "ink3", "ink4", "green", "greenInk", "orange", "orangeInk", "red", "redInk", "accent"] as const;
type WidgetColors = Record<(typeof THEME_COLORS)[number], string>;
/** The phone's color theme. `mode` is the owner's choice, so a widget stays dark when Milagre does. */
export type WidgetTheme = { mode: "system" | Scheme; light: WidgetColors; dark: WidgetColors };

/** What the home screen and lock screen widgets show, written to the App Group container. Titles only, no Chat text. */
export type WidgetSnapshot = {
  version: 1;
  updatedAt: number;
  hideTitles: boolean;
  computers: WidgetComputer[];
  projects: WidgetProject[];
  worktrees: WidgetWorktree[];
  running: WidgetChat[];
  needsYou: WidgetChat[];
  accounts: WidgetAccount[];
  analytics: WidgetAnalytics[];
  theme?: WidgetTheme;
};

export type WidgetSourceProject = {
  path: string;
  name: string;
  state: Pick<CoordinatorState, "worktrees" | "sessions">;
  runs: AgentRuns;
};

export type WidgetSource = {
  id: string;
  name: string;
  online: boolean;
  seenAt: number;
  projects: WidgetSourceProject[];
  accounts?: WidgetAccount[];
  analytics?: WidgetAnalytics;
};

const MINUTE = 60_000;
const LIMIT = { chats: 8, worktrees: 24, projects: 12, accounts: 24, models: 3 } as const;
const floorMinute = (at: number) => Math.floor(at / MINUTE) * MINUTE;

/** A link that opens a new Chat in a Project, or in one of its Worktrees, on the computer with this id. */
export function newChatLink({ computerId, projectPath, worktreeId }: { computerId: string; projectPath: string; worktreeId?: number }): string {
  const worktree = worktreeId === undefined ? "" : `&worktree=${worktreeId}`;
  return `milagre://new-chat?computer=${encodeURIComponent(computerId)}&project=${encodeURIComponent(projectPath)}${worktree}`;
}

function chatStatus(chat: AgentSession, runs: AgentRuns, projectPath: string): WidgetStatus {
  const run = runs[chatKey(projectPath, chat.id)];
  if (run?.questions.length || run?.approvals.length) return "needs-you";
  if (run) return "running";
  if (chat.done_at || chat.summary?.lastOutcome === "completed") return "done";
  if (chat.summary?.lastOutcome === "failed") return "failed";
  return "idle";
}

const RANK: Record<WidgetStatus, number> = { "needs-you": 0, running: 1, failed: 2, done: 3, idle: 4 };

function readProject(computer: WidgetSource, project: WidgetSourceProject, hideTitles: boolean) {
  const chats: WidgetChat[] = [];
  const worktrees: WidgetWorktree[] = [];
  const byWorktree = new Map<number, { chat: AgentSession; status: WidgetStatus; at: number }[]>();
  for (const chat of Object.values(project.state.sessions ?? {})) {
    const status = chatStatus(chat, project.runs, project.path);
    const live = status === "running" || status === "needs-you";
    if (chat.archived || !isListedChat(chat, Math.max(chat.summary?.count ?? 0, live ? 1 : 0), status === "needs-you")) continue;
    const run = project.runs[chatKey(project.path, chat.id)];
    const at = Math.max(run?.startedAt ?? 0, chat.summary?.lastAt ?? 0);
    byWorktree.set(chat.worktree_id, [...(byWorktree.get(chat.worktree_id) ?? []), { chat, status, at }]);
    if (!live) continue;
    chats.push({
      id: `${computer.id}|${chatKey(project.path, chat.id)}`,
      computerId: computer.id,
      project: project.name,
      branch: project.state.worktrees[chat.worktree_id]?.name ?? "",
      title: hideTitles ? "" : chatTitle(chat),
      provider: chat.provider ? providerName(chat.provider) : "",
      status,
      since: run?.startedAt ?? at,
      url: chatLink({ projectPath: project.path, sessionId: chat.id, computer: computer.name }),
    });
  }
  for (const worktree of Object.values(project.state.worktrees ?? {})) {
    const list = (byWorktree.get(worktree.id) ?? []).toSorted((a, b) => b.at - a.at);
    const newest = list[0];
    worktrees.push({
      id: `${computer.id}|${project.path}|${worktree.id}`,
      computerId: computer.id,
      project: project.name,
      branch: worktree.name,
      status: list.reduce<WidgetStatus>((best, item) => (RANK[item.status] < RANK[best] ? item.status : best), newest?.status ?? "idle"),
      added: worktree.diff?.added ?? 0,
      removed: worktree.diff?.removed ?? 0,
      lastAt: newest?.at ?? 0,
      url: newest
        ? chatLink({ projectPath: project.path, sessionId: newest.chat.id, computer: computer.name })
        : newChatLink({ computerId: computer.id, projectPath: project.path, worktreeId: worktree.id }),
    });
  }
  return { chats, worktrees };
}

/** A computer's accounts for the widget: the default account of each agent with a limit first. Read times use the phone's clock,
 * and an account whose check failed keeps the limits it had. */
export function widgetAccounts(
  computerId: string,
  usage: UsageSnapshot,
  { now, previous = [] }: { now: number; previous?: readonly WidgetAccount[] },
): WidgetAccount[] {
  const hostNow = usage.generatedAt ? Date.parse(usage.generatedAt) : now;
  const read = usage.providers.flatMap((item) => {
    if (!item.account) return [];
    const id = `${computerId}|${item.provider}|${item.account.id}`;
    const failed = item.status === "error";
    const before = failed && !item.windows.length ? previous.find((account) => account.id === id) : undefined;
    const account: WidgetAccount = {
      id,
      computerId,
      provider: item.provider,
      name: providerName(item.provider),
      label: item.account.label,
      limits:
        before?.limits ??
        item.windows.map((window) => ({
          label: window.label,
          used: Math.round(window.usedPercent),
          tone: usageTone(window.usedPercent),
          resetsAt: (window.resetsAt && Date.parse(window.resetsAt)) || null,
        })),
      readAt: before?.readAt ?? floorMinute(now - Math.max(0, hostNow - Date.parse(item.updatedAt))),
      failed,
    };
    const rank = (account.limits.length ? 0 : 2) + (item.account.default ? 0 : 1);
    return [{ account, order: rank * PROVIDERS.length + PROVIDERS.indexOf(item.provider) }];
  });
  return read
    .toSorted((a, b) => a.order - b.order)
    .map((item) => item.account)
    .slice(0, LIMIT.accounts);
}

function widgetFigures(report: TokenUsageReport, metric: TokenUsageMetric, priced: boolean): WidgetFigures {
  const whole = metricOf(metric, report.totals);
  const used = tokenTotal(report.totals);
  const quarter = calendarSummary(report.calendar, metric);
  const levels = calendarLevels(report.calendar, metric);
  const weeks = calendarWeeks(report.calendar);
  return {
    total: formatMetric(metric, whole),
    ...(metric === "tokens" ? { unit: "tokens" } : {}),
    details: [
      ...(metric === "cost" ? [`${formatTokenCount(used)} tokens`] : priced ? [formatUsd(report.totals.costUsd)] : []),
      `${formatTokenCount(report.totals.requests)} requests`,
      ...(used > 0 ? [`${Math.round(cacheHitRate(report.totals) * 100)}% from cache`] : []),
    ],
    agents: TOKEN_USAGE_PROVIDERS.flatMap((provider) => {
      const entry = report.providers.find((item) => item.provider === provider);
      const value = entry ? metricOf(metric, entry.totals) : 0;
      if (value <= 0) return [];
      const color = TOKEN_USAGE_PROVIDER_COLORS[provider] ?? "";
      return [{ provider, name: providerName(provider), color, value: formatMetric(metric, value), share: value / whole }];
    }),
    weeks: weeks.map(({ month, days }, at) => ({
      ...(month && !weeks.slice(at + 1, at + 3).some((week) => week.month) ? { month } : {}),
      levels: days.map((day) => (day ? (levels.get(day.key) ?? 0) : -1)),
    })),
    quarter: {
      total: `${formatMetric(metric, quarter.total)}${metric === "tokens" ? " tokens" : ""}`,
      active: `${quarter.active} active ${quarter.active === 1 ? "day" : "days"}`,
      ...(quarter.busiest ? { busiest: `${quarter.busiest.label} (${formatMetric(metric, quarter.busiest.value)})` } : {}),
    },
    models: report.models.slice(0, LIMIT.models).map((model) => ({
      provider: model.provider,
      name: model.model,
      value: metric === "cost" && !model.priced ? "Unpriced" : formatMetric(metric, metricOf(metric, model.totals)),
    })),
  };
}

/** A computer's token usage for the widget, from its report of the past 7 days. */
export function widgetAnalytics(computerId: string, report: TokenUsageReport, now: number): WidgetAnalytics {
  const priced = report.calendar.some((day) => day.costUsd > 0);
  return {
    computerId,
    readAt: floorMinute(now),
    cost: widgetFigures(report, priced ? "cost" : "tokens", priced),
    tokens: widgetFigures(report, "tokens", priced),
  };
}

export function widgetTheme(settings: { mode: WidgetTheme["mode"]; colorTheme: ThemeChoice; customTheme: CustomTheme | null }): WidgetTheme {
  const colors = (scheme: Scheme) => {
    const palette = resolvePalette(settings.colorTheme, scheme, settings.customTheme);
    return Object.fromEntries(THEME_COLORS.map((name) => [name, palette[name]])) as WidgetColors;
  };
  return { mode: settings.mode, light: colors("light"), dark: colors("dark") };
}

/** The widget snapshot for these computers, most recently active first. Times are whole minutes, so an unchanged
 * computer writes the same snapshot until a minute passes. */
export function widgetSnapshot(
  sources: readonly WidgetSource[],
  { now, hideTitles, theme }: { now: number; hideTitles: boolean; theme?: WidgetTheme },
): WidgetSnapshot {
  const computers: { computer: WidgetComputer; lastAt: number }[] = [];
  const projects: WidgetProject[] = [];
  const worktrees: WidgetWorktree[] = [];
  const chats: WidgetChat[] = [];
  for (const source of sources) {
    let lastAt = 0;
    let running = 0;
    let needsYou = 0;
    for (const project of source.projects) {
      const read = readProject(source, project, hideTitles);
      const projectAt = Math.max(0, ...read.worktrees.map((worktree) => worktree.lastAt));
      lastAt = Math.max(lastAt, projectAt);
      running += read.chats.filter((chat) => chat.status === "running").length;
      needsYou += read.chats.filter((chat) => chat.status === "needs-you").length;
      worktrees.push(...read.worktrees);
      chats.push(...read.chats);
      projects.push({
        id: `${source.id}|${project.path}`,
        computerId: source.id,
        name: project.name,
        lastAt: projectAt,
        url: newChatLink({ computerId: source.id, projectPath: project.path }),
      });
    }
    computers.push({ computer: { id: source.id, name: source.name, online: source.online, seenAt: floorMinute(source.seenAt), running, needsYou }, lastAt });
  }
  const newest = <T extends { lastAt: number }>(list: T[]) => list.toSorted((a, b) => b.lastAt - a.lastAt);
  return {
    version: 1,
    updatedAt: floorMinute(now),
    hideTitles,
    computers: newest(computers).map((item) => item.computer),
    projects: newest(projects).slice(0, LIMIT.projects),
    worktrees: newest(worktrees).slice(0, LIMIT.worktrees),
    running: chats
      .filter((chat) => chat.status === "running")
      .toSorted((a, b) => b.since - a.since)
      .slice(0, LIMIT.chats),
    needsYou: chats
      .filter((chat) => chat.status === "needs-you")
      .toSorted((a, b) => a.since - b.since)
      .slice(0, LIMIT.chats),
    accounts: sources.flatMap((source) => source.accounts ?? []),
    analytics: sources.flatMap((source) => source.analytics ?? []),
    ...(theme ? { theme } : {}),
  };
}
