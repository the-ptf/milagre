import type { LinearIssuesResult } from "./linear.ts";
import type { OrchestratorTask } from "./orchestrator.mjs";
import type { PendingAsk } from "./subchat-states.ts";
import type { PullRequestList, PullRequestListItem } from "./pull-request-list.d.mts";

/** `text` is the row's title. `whole`: it shows everything an approval allows, so the row can offer Allow; otherwise it opens the request. */
export type TodayAsk =
  | { kind: "approval"; chatId: string; requestId: string; text: string; whole: boolean }
  | { kind: "question"; chatId: string; requestId: string; text: string };

/** One Angelo task as both apps' Boards place it. `since` is when it started waiting or working; `doneAt` when it finished. */
export type TodayTask = {
  id: string;
  title: string;
  projectPath: string | null;
  column: "running" | "needs" | "review" | "done";
  kind: string;
  ask: TodayAsk | null;
  question?: string | null;
  detail?: string;
  since?: number | null;
  doneAt?: number | null;
};

export type TodayLinearIssue = { projectName?: string; key: string; title: string; url: string; priority?: number };
export type TodayGithubIssue = { projectPath: string; projectName: string; number: number; title: string; url: string };

/** A Routine as `routines:list` returns it, Angelo's PR watches (`trigger.kind: "pull-request"`, `angelo: true`) included. */
export type TodayRoutine = {
  id: string;
  name: string;
  trigger: { kind: string; url?: string; number?: number };
  target?: { kind: string };
  enabled?: boolean;
  nextRunAt?: number | null;
  completedAt?: number;
  angelo?: boolean;
};

export type TodayAction =
  | { kind: "allow"; label: string; chatId: string; requestId: string; taskId: string }
  | { kind: "answer" | "open-task" | "start"; label: string; taskId: string }
  | { kind: "merge"; label: string; url: string; number: number; cwd: string | null; head: string }
  | { kind: "open-pr"; label: string; url: string; number: number; cwd: string | null }
  | { kind: "give"; label: string; url: string; prompt: string };

export type TodayItem = {
  projectName?: string;
  pr?: PullRequestListItem;
  key: string;
  projectPath: string | null;
  title: string;
  meta: string;
  tag?: string;
  url?: string;
  taskId?: string;
  source?: "linear" | "github";
  action?: TodayAction;
  /** Scheduled, not running now. */
  idle?: boolean;
};

export type TodayDone = {
  projectName?: string;
  pr?: PullRequestListItem;
  key: string;
  projectPath: string | null;
  title: string;
  taskId?: string;
  url?: string;
  at: number;
};

export type TodaySections = { needs: TodayItem[]; queue: TodayItem[]; working: TodayItem[]; done: TodayDone[] };

export function todayActionKey(action: TodayAction): string;
export function todayAgo(at: number, now: number): string;
export function nextRunText(at: number, now: number): string;
export function todayPlace(task: Pick<OrchestratorTask, "state" | "startAt">, card: Pick<TodayTask, "column" | "kind">): Pick<TodayTask, "column" | "kind">;
export function todayAsk(ask: PendingAsk<{ requestId: string; questions?: { question: string }[] }> | null, chatId: string | null): TodayAsk | null;
export function todaySections(input: {
  tasks?: TodayTask[];
  pullRequests?: PullRequestListItem[];
  linear?: TodayLinearIssue[];
  github?: TodayGithubIssue[];
  routines?: TodayRoutine[];
  requests?: string[];
  project?: string | null;
  now: number;
}): TodaySections;
export function readTodayLinear(
  read: (workspace?: string) => LinearIssuesResult | null | Promise<LinearIssuesResult | null>,
): Promise<TodayFeed<TodayLinearIssue> | null>;
export function todayGithub(
  result: { issues?: { number: number; title: string; url: string; state?: string }[] } | { error: string } | null | undefined,
  project: { path: string; name?: string },
): TodayGithubIssue[];

export function todayDestination(
  item: TodayItem | TodayDone,
  openOnGithub: boolean,
): { kind: "task"; id: string } | { kind: "pr"; pr: PullRequestListItem } | { kind: "browser"; url: string } | { kind: "external"; url: string } | null;
export function todayIsClear(
  sections: TodaySections,
  loading: Record<keyof TodaySections, boolean>,
  unavailable: Record<keyof TodaySections, boolean>,
): boolean;
export const todayEmpty: Record<keyof TodaySections | "unavailable" | "title" | "detail", string>;
export const todaySky: { clouds: string; stars: string; dots: string };
export function todayLoading(feeds: {
  pullRequests: boolean;
  github: boolean;
  linear: boolean;
  routines: boolean;
  openOnly?: boolean;
}): Record<keyof TodaySections, boolean>;

export type TodayFeed<T> = { items: T[]; complete: boolean; failure?: "read" | "workspace" | "open" };
export function todayFeed<T>(previous: TodayFeed<T> | undefined, result: TodayFeed<T> | null): TodayFeed<T>;
export function todayActivity(
  done: TodayDone[],
  linearCount: number | null,
  unavailable?: { pullRequests?: boolean; linear?: boolean; openOnly?: boolean },
): { label: string; count: number | null; percent: number }[];
export function readTodayPullRequests(
  read: (request: { state: "open" | "merged"; updatedSince?: number }) => Promise<PullRequestList>,
  now: number,
): Promise<TodayFeed<PullRequestListItem>>;
