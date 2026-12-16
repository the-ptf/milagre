import type { Caller } from "./access.ts";
import { GitHubError, type GitHub, type Job, type Run } from "./github.ts";
import { parseLoadReport, type ComputerLoad, type LoadRange, type LoadStore } from "./load.ts";
import type { Updates } from "./updates.ts";

export interface LoadToken {
  clientId: string;
  clientSecret: string;
}

export interface ServiceParts {
  origin: string;
  repository: string;
  loadToken: LoadToken | null;
  identify: (request: Request) => Promise<Caller | null>;
  github: GitHub;
  load: LoadStore;
  updates: () => Updates;
  page: (request: Request) => Promise<Response>;
  now?: () => number;
}

const RUNS_FRESH = 20_000;
const BUILDS_FRESH = 60_000;
const BUILDS = "mobile-release.yml";
const BODY_LIMIT = 4096;

const HEADERS = {
  "cache-control": "no-store",
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

const json = (body: unknown, status = 200) => Response.json(body, { status });
const refuse = (status: number, error: string) => json({ error }, status);

function kept<T>(fresh: number, now: () => number, read: () => Promise<T>) {
  let last: { at: number; value: Promise<T> } | null = null;
  return Object.assign(
    () => {
      if (last && now() - last.at < fresh) return last.value;
      const value = read();
      const entry = { at: now(), value };
      last = entry;
      value.catch(() => {
        if (last === entry) last = null;
      });
      return value;
    },
    { forget: () => (last = null) },
  );
}

const jobsOn = (runs: Run[], computer: string): (Job & { run: Pick<Run, "title" | "branch" | "url"> })[] =>
  runs.flatMap(({ title, branch, url, jobs }) => jobs.filter((job) => job.runner === computer).map((job) => ({ ...job, run: { title, branch, url } })));

async function bodyOf(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > BODY_LIMIT) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function failure(error: unknown): Response {
  if (error instanceof GitHubError) return refuse(502, `${error.message}.`);
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "VERSION_CONFLICT") return refuse(409, "This update changed since you opened it. Try again.");
  if (code === "RELEASE_NOT_FOUND") return refuse(404, "This update no longer exists.");
  console.error(error);
  return refuse(500, "The console ran into a problem.");
}

const JOIN_PREFIX = "milagre-join-";

export function consoleService({ origin, repository, loadToken, identify, github, load, updates, page, now = Date.now }: ServiceParts) {
  const active = kept(RUNS_FRESH, now, async () => {
    const [runners, { runs, more }] = await Promise.all([github.runners(), github.activeRuns()]);
    return { runners, runs, more };
  });
  const builds = kept(BUILDS_FRESH, now, () => github.latestRuns(BUILDS, 8));

  async function runnersPage(range: LoadRange) {
    const [{ runners, runs, more }, finished] = await Promise.all([active(), builds()]);
    const loads = load.read(range, now());
    const computer = (name: string, online: boolean | null, busy: boolean, found: ComputerLoad | null) => ({
      name,
      online,
      busy,
      load: found,
      job: jobsOn(runs, name).find((job) => job.state === "running") ?? null,
      finished: jobsOn(finished, name)
        .filter((job) => job.finishedAt)
        .slice(0, 5),
    });
    const registered = new Set(runners.map((runner) => runner.name));
    return {
      computers: [
        ...runners.map(({ name, online, busy }) => computer(name, online, busy, loads.get(name) ?? null)),
        ...[...loads].filter(([name]) => !registered.has(name)).map(([name, found]) => computer(name, null, false, found)),
      ],
      runs,
      more,
      at: now(),
    };
  }

  async function buildsPage() {
    return { builds: (await builds()).filter((run) => run.jobs.length > 0) };
  }

  async function turnUpdate(request: Request, id: string) {
    const { enabled, revision } = ((await bodyOf(request)) ?? {}) as { enabled?: unknown; revision?: unknown };
    if (typeof enabled !== "boolean" || !Number.isSafeInteger(revision)) return refuse(400, "Say whether the update is on, and its revision.");
    await updates().turn(id, enabled, revision as number);
    return json({ updates: await updates().list() });
  }

  async function joinCode() {
    if (!loadToken) return refuse(503, "Set LOAD_CLIENT_SECRET in the console's secrets to add a computer.");
    const { token, expiresAt } = await github.registrationToken();
    const code = { repository, console: origin, runnerToken: token, expiresAt, ...loadToken };
    return json({ code: JOIN_PREFIX + btoa(JSON.stringify(code)), expiresAt });
  }

  async function removeComputer(name: string) {
    const runner = (await github.runners()).find((candidate) => candidate.name === name);
    if (runner?.busy) return refuse(409, `${name} is running a build. Remove it when the build ends.`);
    if (runner) await github.removeRunner(runner.id);
    load.forget(name);
    active.forget();
    return new Response(null, { status: 204 });
  }

  async function saveLoad(request: Request) {
    const report = parseLoadReport(await bodyOf(request));
    if (!report) return refuse(400, "This load report isn't valid.");
    load.save(report, now());
    return new Response(null, { status: 204 });
  }

  async function route(request: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(request.url);
    const caller = await identify(request);
    if (!caller) return refuse(403, "Sign in to open the console.");
    const path = `${request.method} ${pathname}`;
    if (caller.kind === "computer") return path === "POST /api/load" ? saveLoad(request) : refuse(403, "A computer can only report its load.");
    if (path === "GET /api/runners") return json(await runnersPage(searchParams.get("range") === "day" ? "day" : "hour"));
    if (path === "GET /api/updates") return json({ updates: await updates().list() });
    if (path === "GET /api/builds") return json(await buildsPage());
    if (path === "POST /api/join") return request.headers.get("origin") === origin ? joinCode() : refuse(403, "Open the console to add a computer.");
    const computer = /^DELETE \/api\/computers\/([\w.-]{1,64})$/.exec(path);
    if (computer) return request.headers.get("origin") === origin ? removeComputer(computer[1]!) : refuse(403, "Open the console to remove a computer.");
    const update = /^POST \/api\/updates\/([0-9a-f-]{36})$/.exec(path);
    if (update) return request.headers.get("origin") === origin ? turnUpdate(request, update[1]!) : refuse(403, "Open the console to change an update.");
    if (pathname.startsWith("/api/") || (request.method !== "GET" && request.method !== "HEAD")) return refuse(404, "Not found.");
    return page(request);
  }

  return async (request: Request): Promise<Response> => {
    const answer = await route(request).catch(failure);
    const headers = new Headers(answer.headers);
    for (const [name, value] of Object.entries(HEADERS)) headers.set(name, value);
    return new Response(answer.body, { status: answer.status, headers });
  };
}
