import { useEffect, useMemo, useState } from "react";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import type { PullRequestListItem } from "@milagre/shared/pull-request-list";
import { todaySections, type TodayGithubIssue, type TodayLinearIssue, type TodayRoutine } from "@milagre/shared/orchestrator-today";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import type { TaskCard } from "./orchestrator-board.ts";
import { readOrchestratorProjects } from "./orchestrator-names.ts";
import { taskRequests, todayTasks } from "./orchestrator-today.ts";
import { computerOfRoutine, useRoutines } from "./routines.ts";
import { bridgeFor } from "./computer-bridge.ts";

const REFRESH_MS = 2 * 60_000;
const RETRY_MS = 15_000;
const local = () => bridgeFor(LOCAL_COMPUTER);

type Sources = { pullRequests: PullRequestListItem[]; linear: TodayLinearIssue[]; github: TodayGithubIssue[] };

/** Open and merged PRs, or null when a read failed, so the last ones stay until a retry reads them. */
async function readPullRequests(): Promise<PullRequestListItem[] | null> {
  const read = (state: "open" | "merged") =>
    local()
      .listPullRequests({ state })
      .then(
        (list) => list?.items ?? [],
        () => null,
      );
  const [open, merged] = await Promise.all([read("open"), read("merged")]);
  return open && merged ? [...open, ...merged] : null;
}

async function readLinear(): Promise<TodayLinearIssue[]> {
  const first = await local().listLinearIssues("", {});
  if (!first || !("issues" in first)) return [];
  const others = (first.workspaces ?? []).filter((workspace) => workspace.id !== first.workspace);
  const more = await Promise.all(
    others.map((workspace) =>
      local()
        .listLinearIssues("", { workspace: workspace.id })
        .catch(() => null),
    ),
  );
  return [first, ...more]
    .flatMap((result) => (result && "issues" in result ? result.issues : []))
    .filter((issue) => issue.state.type !== "completed" && issue.state.type !== "canceled")
    .map((issue) => ({ key: issue.key, title: issue.title, url: issue.url, ...(issue.priority ? { priority: issue.priority } : {}) }));
}

async function readGithub(projects: readonly { path: string; name: string }[]): Promise<TodayGithubIssue[]> {
  const reads = await Promise.all(
    projects.map(async (project) => {
      const result = await local()
        .listGithubIssues(project.path, "assignee:@me")
        .catch(() => null);
      if (!result || !("issues" in result)) return [];
      return result.issues
        .filter((issue) => issue.state === "open")
        .map((issue) => ({ projectPath: project.path, projectName: project.name, number: issue.number, title: issue.title, url: issue.url }));
    }),
  );
  return reads.flat();
}

function useSources(projects: readonly { path: string; name: string }[]): Sources {
  const [sources, setSources] = useState<Sources>({ pullRequests: [], linear: [], github: [] });
  const projectKey = JSON.stringify(projects.map((project) => [project.path, project.name]));
  useEffect(() => {
    let alive = true;
    let reads = 0;
    let retry: number | undefined;
    const listed: [string, string][] = JSON.parse(projectKey);
    const reload = () => {
      const read = ++reads;
      void readPullRequests().then((pullRequests) => {
        if (!alive || read !== reads) return;
        if (pullRequests) setSources((last) => ({ ...last, pullRequests }));
        else if (retry === undefined) retry = window.setTimeout(() => ((retry = undefined), reload()), RETRY_MS);
      });
      void readLinear().then(
        (linear) => alive && setSources((last) => ({ ...last, linear })),
        () => alive && setSources((last) => ({ ...last, linear: [] })),
      );
      void readGithub(listed.map(([path, name]) => ({ path, name }))).then((github) => alive && setSources((last) => ({ ...last, github })));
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
  return sources;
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
  const sources = useSources(projects);
  const { routines } = useRoutines();
  const mine = useMemo(() => routines.filter((routine) => computerOfRoutine(routine) === LOCAL_COMPUTER) as unknown as TodayRoutine[], [routines]);
  return useMemo(
    () => todaySections({ tasks: todayTasks(cards), routines: mine, requests: taskRequests(tasks), project, now, ...sources }),
    [cards, mine, tasks, project, now, sources],
  );
}
