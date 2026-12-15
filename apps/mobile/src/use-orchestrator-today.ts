import { useCallback, useEffect, useMemo, useState } from "react";
import { useFocusEffect } from "expo-router";
import type { PullRequestList, PullRequestListItem } from "@milagre/shared/pull-request-list";
import type { LinearIssuesResult } from "@milagre/shared/linear";
import {
  readTodayLinear,
  todayGithub,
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

const quiet = <T>(read: Promise<T>): Promise<T | null> => read.catch(() => null);

/** Open and merged PRs, or null when a read failed, so the last ones stay until a retry reads them. */
async function readPullRequests(client: Client): Promise<PullRequestListItem[] | null> {
  const lists = await Promise.all((["open", "merged"] as const).map((state) => quiet(client.call<PullRequestList>("pull-requests:list", [{ state }]))));
  if (lists.some((list) => !list)) return null;
  return lists.flatMap((list) => (list && Array.isArray(list.items) ? list.items : []));
}

async function readFeeds(
  client: Client,
  projects: readonly { path: string; name?: string }[],
): Promise<Omit<Feeds, "pullRequests"> & { pullRequests: PullRequestListItem[] | null }> {
  const [pullRequests, linear, routines] = await Promise.all([
    readPullRequests(client),
    readTodayLinear((workspace) => client.call<LinearIssuesResult>("linear:issues", [{ query: "", ...(workspace ? { workspace } : {}) }])),
    quiet(client.call<{ routines?: TodayRoutine[] } | null>("routines:list", [])),
  ]);
  const github: TodayGithubIssue[] = [];
  for (const project of projects) {
    const result = await quiet(client.call<unknown>("github:issues", [{ projectPath: project.path, query: "assignee:@me" }]));
    github.push(...todayGithub(result as Parameters<typeof todayGithub>[0], project));
  }
  return { pullRequests, linear, github, routines: routines?.routines ?? [] };
}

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
  const [feeds, setFeeds] = useState(NO_FEEDS);
  const projectKey = projects.map((project) => `${project.path}\t${project.name ?? ""}`).join("\n");
  const { client } = home;
  const [tick, setTick] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setTick((count) => count + 1);
      const timer = setInterval(() => setTick((count) => count + 1), REFRESH_MS);
      return () => clearInterval(timer);
    }, []),
  );
  useEffect(() => {
    if (!client) return;
    let live = true;
    const paths = projectKey
      .split("\n")
      .filter(Boolean)
      .map((line) => ({ path: line.split("\t")[0] ?? "", name: line.split("\t")[1] || undefined }));
    let retry: ReturnType<typeof setTimeout> | undefined;
    void (async () => {
      const next = await readFeeds(client, paths);
      if (!live) return;
      setFeeds((last) => ({ ...next, pullRequests: next.pullRequests ?? last.pullRequests }));
      if (!next.pullRequests) retry = setTimeout(() => setTick((count) => count + 1), RETRY_MS);
    })();
    const off = onPullRequestListChanged(client, () => setTick((count) => count + 1));
    return () => {
      live = false;
      clearTimeout(retry);
      off();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `tick` is the re-read signal
  }, [client, projectKey, tick]);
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
  return { today, now, items, home, store, refresh };
}
