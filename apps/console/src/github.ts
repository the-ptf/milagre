type JobState = "waiting" | "running" | "passed" | "failed" | "stopped";
export interface Job {
  name: string;
  state: JobState;
  startedAt: string | null;
  finishedAt: string | null;
  runner: string | null;
  step: { name: string; done: number; total: number } | null;
  url: string;
}

export interface Run {
  id: number;
  title: string;
  workflow: string;
  branch: string;
  commit: string;
  pullRequest: number | null;
  state: JobState | "approval";
  createdAt: string;
  url: string;
  jobs: Job[];
}

export interface Runner {
  id: number;
  name: string;
  online: boolean;
  busy: boolean;
}

interface ApiStep {
  name: string;
  status: string;
}

interface ApiJob {
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
  runner_name: string | null;
  html_url: string;
  steps?: ApiStep[];
}

interface ApiRun {
  id: number;
  name: string;
  display_title: string;
  head_branch: string | null;
  head_sha: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  html_url: string;
  pull_requests?: { number: number }[];
}

const ACTIVE = ["in_progress", "queued", "pending"];
const NEEDS_APPROVAL = "waiting";
const RUNS_WITH_JOBS = 12;
const GITHUB_RUNNER = /^GitHub Actions /;

function stateOf(status: string, conclusion: string | null): JobState {
  if (status === "in_progress") return "running";
  if (status !== "completed") return "waiting";
  if (conclusion === "success") return "passed";
  return conclusion === "cancelled" || conclusion === "skipped" || conclusion === "neutral" ? "stopped" : "failed";
}

function stepOf(steps: ApiStep[]): Job["step"] {
  const current = steps.find((step) => step.status === "in_progress");
  return current ? { name: current.name, done: steps.filter((step) => step.status === "completed").length, total: steps.length } : null;
}

const toJob = (job: ApiJob): Job => ({
  name: job.name,
  state: stateOf(job.status, job.conclusion),
  startedAt: job.started_at,
  finishedAt: job.completed_at,
  runner: job.runner_name && !GITHUB_RUNNER.test(job.runner_name) ? job.runner_name : null,
  step: stepOf(job.steps ?? []),
  url: job.html_url,
});

function runState(run: ApiRun, jobs: Job[]): Run["state"] {
  if (run.status === "waiting") return "approval";
  const state = stateOf(run.status, run.conclusion);
  return state === "waiting" && jobs.some((job) => job.state !== "waiting") ? "running" : state;
}

const toRun = (run: ApiRun, jobs: Job[]): Run => ({
  id: run.id,
  title: run.display_title,
  workflow: run.name,
  branch: run.head_branch ?? "",
  commit: run.head_sha.slice(0, 7),
  pullRequest: run.pull_requests?.[0]?.number ?? null,
  state: runState(run, jobs),
  createdAt: run.created_at,
  url: run.html_url,
  jobs,
});

export class GitHubError extends Error {}

export function github(repository: string, token: string, fetcher: typeof fetch = (...args) => fetch(...args)) {
  async function get<T>(path: string, method = "GET"): Promise<T> {
    const answer = await fetcher(`https://api.github.com/repos/${repository}/actions/${path}`, {
      method,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${token}`,
        "user-agent": "milagre-console",
        "x-github-api-version": "2022-11-28",
      },
    });
    if (!answer.ok) throw new GitHubError(`GitHub answered ${answer.status}`);
    return (answer.status === 204 ? undefined : await answer.json()) as T;
  }
  const jobsOf = async (run: ApiRun) =>
    (await get<{ jobs: ApiJob[] }>(`runs/${run.id}/jobs?per_page=100`)).jobs.filter((job) => job.conclusion !== "skipped").map(toJob);
  const withJobs = (runs: ApiRun[]) => Promise.all(runs.map(async (run) => toRun(run, await jobsOf(run))));
  return {
    async runners(): Promise<Runner[]> {
      const { runners } = await get<{ runners: { id: number; name: string; status: string; busy: boolean }[] }>("runners?per_page=100");
      return runners.map(({ id, name, status, busy }) => ({ id, name, online: status === "online", busy }));
    },
    async removeRunner(id: number): Promise<void> {
      await get<void>(`runners/${id}`, "DELETE");
    },
    async activeRuns(): Promise<{ runs: Run[]; more: number }> {
      const runsIn = async (status: string) => (await get<{ workflow_runs: ApiRun[] }>(`runs?per_page=50&status=${status}`)).workflow_runs;
      const [approvals, ...pages] = await Promise.all([NEEDS_APPROVAL, ...ACTIVE].map(runsIn));
      const runs = [...new Map(pages.flatMap((page) => page.sort((a, b) => b.created_at.localeCompare(a.created_at))).map((run) => [run.id, run])).values()];
      const waiting = approvals!.filter((approval) => !runs.some((run) => run.id === approval.id));
      return {
        runs: [...waiting.map((run) => toRun(run, [])), ...(await withJobs(runs.slice(0, RUNS_WITH_JOBS)))],
        more: Math.max(0, runs.length - RUNS_WITH_JOBS),
      };
    },
    async registrationToken(): Promise<{ token: string; expiresAt: string }> {
      const registration = await get<{ token: string; expires_at: string }>("runners/registration-token", "POST");
      return { token: registration.token, expiresAt: registration.expires_at };
    },
    async latestRuns(workflow: string, count: number): Promise<Run[]> {
      const { workflow_runs } = await get<{ workflow_runs: ApiRun[] }>(`workflows/${workflow}/runs?per_page=${count}`);
      return withJobs(workflow_runs);
    },
  };
}
export type GitHub = ReturnType<typeof github>;
