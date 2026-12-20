import { useEffect, useMemo, useState } from "react";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import type { PullRequestListItem } from "@milagre/shared/pull-request-list";
import {
  readTodayLinear,
  todayGithub,
  todayActivity,
  readTodayPullRequests,
  todayFeed,
  type TodayFeed,
  todayLoading,
  todaySections,
  type TodayGithubIssue,
  type TodayLinearIssue,
  type TodayRoutine,
} from "@milagre/shared/orchestrator-today";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import type { TaskCard } from "./orchestrator-board.ts";
import { readOrchestratorProjects } from "./orchestrator-names.ts";
import { taskRequests, todayTasks } from "./orchestrator-today.ts";
import { computerOfRoutine, useRoutines } from "./routines.ts";
import { bridgeFor } from "./computer-bridge.ts";

const REFRESH_MS = 2 * 60_000;
const RETRY_MS = 15_000;
const local = () => bridgeFor(LOCAL_COMPUTER);

type Sources = { pullRequests?: TodayFeed<PullRequestListItem>; linear?: TodayFeed<TodayLinearIssue>; github?: TodayFeed<TodayGithubIssue> };

const readLinear = () => readTodayLinear((workspace) => local().listLinearIssues("", { workspace, today: true }));

async function readGithub(projects: readonly { path: string; name: string }[]): Promise<TodayFeed<TodayGithubIssue>> {
  const reads = await Promise.all(
    projects.map((project) =>
      local()
        .listGithubIssues(project.path, "assignee:@me")
        .catch(() => null),
    ),
  );
  const complete = reads.every((result) => result && ("issues" in result || result.code === "issues-off" || result.code === "no-github"));
  return { items: projects.flatMap((project, i) => todayGithub(reads[i], project)), complete, failure: complete ? undefined : "read" };
}

function useSources(projects: readonly { path: string; name: string }[]) {
  const [loading, setLoading] = useState({ pullRequests: true, linear: true, github: true });
  const [sources, setSources] = useState<Sources>({});
  const projectKey = JSON.stringify(projects.map((project) => [project.path, project.name]));
  useEffect(() => {
    let alive = true;
    let reads = 0;
    let retry: number | undefined;
    const listed: [string, string][] = JSON.parse(projectKey);
    const reload = () => {
      const read = ++reads;
      setLoading({ pullRequests: true, linear: true, github: true });
      const finish = (key: keyof Sources) => {
        if (alive && read === reads) setLoading((last) => ({ ...last, [key]: false }));
      };
      void readTodayPullRequests((request) => local().listPullRequests(request), Date.now())
        .then((pullRequests) => {
          if (!alive || read !== reads) return;
          setSources((last) => ({ ...last, pullRequests: todayFeed(last.pullRequests, pullRequests) }));
          if (pullRequests.failure && retry === undefined) retry = window.setTimeout(() => ((retry = undefined), reload()), RETRY_MS);
        })
        .finally(() => finish("pullRequests"));
      void readLinear()
        .then((linear) => alive && read === reads && setSources((last) => ({ ...last, linear: todayFeed(last.linear, linear) })))
        .finally(() => finish("linear"));
      void readGithub(listed.map(([path, name]) => ({ path, name })))
        .then((github) => alive && read === reads && setSources((last) => ({ ...last, github: todayFeed(last.github, github) })))
        .finally(() => finish("github"));
    };
    reload();
    const timer = window.setInterval(reload, REFRESH_MS);
    const off = local().onPullRequestListChanged?.(() => reload());
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.clearTimeout(retry);
      off?.();
    };
  }, [projectKey]);
  return { sources, loading };
}

/** Today for this computer's Angelo: its Board tasks, this computer's PRs, assigned issues and Angelo's Routines. */
export function useOrchestratorToday({
  cards,
  tasks,
  projects,
  project,
  now,
}: {
  cards: readonly TaskCard[];
  tasks: readonly OrchestratorTask[];
  projects: readonly { path: string; name: string }[];
  project: string | null;
  now: number;
}) {
  useEffect(readOrchestratorProjects, []);
  const { sources, loading } = useSources(projects);
  const { routines, byComputer } = useRoutines();
  const mine = useMemo(() => routines.filter((routine) => computerOfRoutine(routine) === LOCAL_COMPUTER) as unknown as TodayRoutine[], [routines]);
  const failed = {
    openOnly: sources.pullRequests?.failure === "open",
    pullRequests: sources.pullRequests?.complete === false,
    linear: !project && sources.linear?.complete === false,
    github: sources.github?.complete === false,
    routines: Boolean(byComputer[LOCAL_COMPUTER]?.error),
  };
  const today = useMemo(
    () =>
      todaySections({
        tasks: todayTasks(cards),
        routines: mine,
        requests: taskRequests(tasks),
        project,
        now,
        pullRequests: sources.pullRequests?.items,
        linear: sources.linear?.items,
        github: sources.github?.items,
      }),
    [cards, mine, tasks, project, now, sources],
  );
  return {
    today,
    activity: todayActivity(today.done, project ? null : (sources.linear?.items.length ?? 0), failed),
    unavailable: todayLoading(failed),
    loading: todayLoading({ ...loading, routines: !byComputer[LOCAL_COMPUTER] }),
  };
}
