import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import type { PullRequestList, PullRequestListItem } from "@milagre/shared/pull-request-list";
import type { LinearIssuesResult } from "@milagre/shared/linear";
import {
  readTodayLinear,
  todayGithub,
  todayActivity,
  todayPrRequest,
  todayLoading,
  todaySections,
  type TodayGithubIssue,
  type TodayLinearIssue,
  type TodayRoutine,
  type TodaySections,
} from "@milagre/shared/orchestrator-today";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import type { Client } from "./client";
import { todayTasks } from "./orchestrator-today.ts";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorBoard } from "./use-orchestrator-board";
import { useOrchestratorClient } from "./use-orchestrator-client";
import { routableProjects, useOrchestratorProjects } from "./use-orchestrator-lists";
import { useTicker } from "./orchestrator-thread";
import { onPullRequestListChanged } from "./pr-status";

const NO_TASKS: OrchestratorTask[] = [];
const REFRESH_MS = 2 * 60_000;
const RETRY_MS = 15_000;

type Feeds = { pullRequests: PullRequestListItem[]; linear: TodayLinearIssue[]; github: TodayGithubIssue[]; routines: TodayRoutine[] };
const NO_FEEDS: Feeds = { pullRequests: [], linear: [], github: [], routines: [] };

type Reads = { client: Client; started: Record<keyof Feeds, number>; applied: Record<keyof Feeds, number>; retry: ReturnType<typeof setTimeout> | undefined };
const NO_READS = { pullRequests: 0, linear: 0, github: 0, routines: 0 };

function quiet<T>(read: Promise<T>): Promise<T | null> {
  return read.catch(() => null);
}

/** Open and merged PRs, or null when a read failed, so the last ones stay until a retry reads them. */
async function readPullRequests(client: Client): Promise<PullRequestListItem[] | null> {
  const lists = await Promise.all(
    (["open", "merged"] as const).map((state) => quiet(client.call<PullRequestList>("pull-requests:list", [todayPrRequest(state, Date.now())]))),
  );
  if (lists.some((list) => !list)) return null;
  return lists.flatMap((list) => (list && Array.isArray(list.items) ? list.items : []));
}

/** Angelo's Routines, or null when the read failed. */
async function readRoutines(client: Client): Promise<TodayRoutine[] | null> {
  const result = await quiet(client.call<{ routines?: TodayRoutine[] } | null>("routines:list", []));
  return result ? (result.routines ?? []) : null;
}

/** The Projects' assigned issues, or null when every Project's read failed. */
async function readGithub(client: Client, projects: readonly { path: string; name?: string }[]): Promise<TodayGithubIssue[] | null> {
  const github: TodayGithubIssue[] = [];
  let read = 0;
  for (const project of projects) {
    const result = await quiet(client.call<unknown>("github:issues", [{ projectPath: project.path, query: "assignee:@me" }]));
    if (Array.isArray((result as { issues?: unknown } | null)?.issues)) read += 1;
    github.push(...todayGithub(result as Parameters<typeof todayGithub>[0], project));
  }
  return projects.length && !read ? null : github;
}

const readLinear = (client: Client) =>
  readTodayLinear((workspace) =>
    client.call<LinearIssuesResult>("linear:issues", [{ query: "", today: true, fresh: false, ...(workspace ? { workspace } : {}) }]),
  );

/**
 * Angelo's Today on its home computer: Board tasks, PRs, assigned issues and Routines, read again when the screen focuses,
 * when the PR list changes, every two minutes, and soon after a PR read fails.
 */
export function useOrchestratorToday() {
  const home = useOrchestratorClient();
  const { snapshot, confirmed, store } = useOrchestrator(home.client);
  const listed = useOrchestratorProjects(home.client);
  const projects = routableProjects(listed, home.recent);
  const { items } = useOrchestratorBoard(snapshot?.settings.enabled ? snapshot.tasks : NO_TASKS, home.hostId, confirmed);
  const now = useTicker(60_000);
  const [finished, setFinished] = useState<Partial<Record<keyof Feeds, object>>>({});
  const [held, setHeld] = useState<{ client: Client | null; feeds: Feeds }>({ client: null, feeds: NO_FEEDS });
  const { client } = home;
  const feeds = held.client === client ? held.feeds : NO_FEEDS;
  const projectKey = projects.map((project) => `${project.path}\t${project.name ?? ""}`).join("\n");
  const [tick, setTick] = useState(0);
  const batch = useMemo(() => ({ client, projectKey, tick }), [client, projectKey, tick]);
  const pending = (key: keyof Feeds) => !!client && finished[key] !== batch;
  const loading = todayLoading({ pullRequests: pending("pullRequests"), linear: pending("linear"), routines: pending("routines"), github: pending("github") });
  useFocusEffect(
    useCallback(() => {
      setTick((count) => count + 1);
      const timer = setInterval(() => setTick((count) => count + 1), REFRESH_MS);
      return () => clearInterval(timer);
    }, []),
  );
  const reads = useRef<Reads | null>(null);
  useEffect(() => {
    if (!client) return;
    if (reads.current?.client !== client) {
      clearTimeout(reads.current?.retry);
      reads.current = { client, started: { ...NO_READS }, applied: { ...NO_READS }, retry: undefined };
    }
    const mine = reads.current;
    const paths = projectKey
      .split("\n")
      .filter(Boolean)
      .map((line) => ({ path: line.split("\t")[0] ?? "", name: line.split("\t")[1] || undefined }));
    async function publish<K extends keyof Feeds>(feed: K, read: Promise<Feeds[K] | null>) {
      const order = ++mine.started[feed];
      const value = await read;
      if (reads.current !== mine || order < mine.applied[feed]) return true;
      mine.applied[feed] = order;
      if (order === mine.started[feed]) setFinished((last) => ({ ...last, [feed]: batch }));
      if (value) setHeld((last) => ({ client, feeds: { ...(last.client === client ? last.feeds : NO_FEEDS), [feed]: value } }));
      return Boolean(value);
    }
    void publish("pullRequests", readPullRequests(client)).then((read) => {
      if (!read && !mine.retry) mine.retry = setTimeout(() => ((mine.retry = undefined), setTick((count) => count + 1)), RETRY_MS);
    });
    void publish("linear", readLinear(client));
    void publish("routines", readRoutines(client));
    void publish("github", readGithub(client, paths));
    return onPullRequestListChanged(client, () => setTick((count) => count + 1));
  }, [client, projectKey, batch]);
  useEffect(
    () => () => {
      clearTimeout(reads.current?.retry);
      reads.current = null;
    },
    [],
  );
  const refresh = useCallback(() => setTick((count) => count + 1), []);
  const today = useMemo<TodaySections>(
    () =>
      todaySections({
        tasks: todayTasks(items),
        pullRequests: feeds.pullRequests,
        linear: feeds.linear,
        github: feeds.github,
        routines: feeds.routines,
        requests: (snapshot?.tasks ?? NO_TASKS).map((task) => task.request ?? task.prompt),
        project: null,
        now,
      }),
    [items, feeds, snapshot, now],
  );
  return {
    today,
    activity: todayActivity(today.done, feeds.linear.length),
    now,
    items,
    home,
    store,
    refresh,
    openOnGithub: snapshot?.settings.todayOpenOnGithub === true,
    loading,
  };
}
