import { startCountdown } from "./orchestrator-thread.mjs";
import { pullRequestReady } from "./pull-request-list.mjs";
import { clock } from "./routines.mjs";

const MINUTE = 60_000;
const PRIORITY_TAGS = { 1: "Urgent", 2: "High" };

const startOfDay = (at) => new Date(at).setHours(0, 0, 0, 0);
const sameDay = (at, now) => at !== null && at !== undefined && startOfDay(at) === startOfDay(now);

/** "just now", "12 min", "3 h" or "2 d" since `at`. */
export function todayAgo(at, now) {
  const minutes = Math.floor((now - at) / MINUTE);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
  return `${Math.floor(minutes / (24 * 60))} d`;
}

/** "Next at 9:00", "Next at 9:00 tomorrow" or "Next on Fri 16:00". */
export function nextRunText(at, now) {
  const days = Math.round((startOfDay(at) - startOfDay(now)) / (24 * 60 * MINUTE));
  const time = clock(at);
  if (days <= 0) return `Next at ${time}`;
  if (days === 1) return `Next at ${time} tomorrow`;
  const day = new Intl.DateTimeFormat("en-US", days < 7 ? { weekday: "short" } : { month: "short", day: "numeric" }).format(at);
  return `Next on ${day} ${time}`;
}

/** Where Today lists a Board card. A task held for Start now needs the owner, though the Board keeps it with the running ones. */
export function todayPlace(task, { column, kind }) {
  return task.state === "waiting" && startCountdown(task) === null ? { column: "needs", kind: "held" } : { column, kind };
}

const RUN_COMMAND = "Run this command?";
const SHOWN_COMMAND = 80;
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

/** An approval's row title, and whether it shows everything the owner would allow: one short command, and nothing else asked with it. */
function approvalAsk({ kind, title, command = "" }) {
  const whole = command.trim();
  if (kind !== "command" || !whole || title !== RUN_COMMAND) return { text: title, whole: false };
  if (whole.length <= SHOWN_COMMAND && !INVISIBLE.test(whole)) return { text: `Allow ${whole}?`, whole: true };
  return { text: `Allow ${whole.split("\n")[0].slice(0, SHOWN_COMMAND).trim()}…?`, whole: false };
}

/** A Board card's pending ask (`pendingAsk` from subchat-states) as Today's row needs it; null when it asks nothing. */
export function todayAsk(ask, chatId) {
  if (!ask || !chatId) return null;
  if (ask.kind === "approval") return { kind: "approval", chatId, requestId: ask.request.requestId, ...approvalAsk(ask.request) };
  const question = ask.request.questions?.[0]?.question;
  return { kind: "question", chatId, requestId: ask.request.requestId, text: question || "Answer its question" };
}

/** What one action is, so a button's state never carries over to another action in the same row. */
export function todayActionKey(action) {
  if (action.kind === "allow") return `allow:${action.chatId}:${action.requestId}`;
  if (action.kind === "merge") return `merge:${action.url}:${action.head}`;
  return `${action.kind}:${action.url ?? action.taskId}`;
}

const plainTitle = (title) => title.replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, "");
const sentence = (title) => title.charAt(0).toUpperCase() + title.slice(1);
const prTitle = (pr) => sentence(plainTitle(pr.title));
const prProject = (pr) => pr.projects?.[0] ?? null;
const prFields = (pr) => ({ projectPath: prProject(pr)?.path ?? null, projectName: prProject(pr)?.name || pr.repo, pr, url: pr.url });
const prAction = (pr, kind, label) => ({ kind, label, url: pr.url, number: pr.number, cwd: prProject(pr)?.cwd ?? null });
const mergeAction = (pr) => (pr.headRefOid ? { ...prAction(pr, "merge", "Merge"), head: pr.headRefOid } : prAction(pr, "open-pr", "Open"));
const angeloWatch = (routine) => routine.trigger?.kind === "pull-request" && routine.angelo && !routine.completedAt && routine.enabled !== false;

function taskNeed(task, now) {
  const base = { key: `task:${task.id}`, projectPath: task.projectPath ?? null, taskId: task.id, at: task.since ?? now };
  const ago = task.since ? todayAgo(task.since, now) : null;
  const waiting = ago ? ` · ${ago === "just now" ? "asked" : "waiting"} ${ago}` : "";
  if (task.ask?.kind === "approval") {
    const action = task.ask.whole
      ? { kind: "allow", label: "Allow", chatId: task.ask.chatId, requestId: task.ask.requestId, taskId: task.id }
      : { kind: "answer", label: "Review", taskId: task.id };
    return { ...base, title: task.ask.text, meta: `${task.title}${waiting}`, action };
  }
  if (task.ask?.kind === "question")
    return { ...base, title: task.ask.text, meta: `${task.title}${waiting}`, action: { kind: "answer", label: "Answer", taskId: task.id } };
  if (task.kind === "answer")
    return {
      ...base,
      title: task.question || task.title,
      meta: `${task.title}${waiting}`,
      action: { kind: "answer", label: "Answer", taskId: task.id },
    };
  if (task.kind === "held")
    return { ...base, title: task.title, meta: `Ready to start${ago ? ` · ${ago}` : ""}`, action: { kind: "start", label: "Start now", taskId: task.id } };
  if (task.kind === "pick-project")
    return {
      ...base,
      title: `Pick a Project for “${task.title}”`,
      meta: task.detail || "Angelo isn't sure where it goes",
      action: { kind: "open-task", label: "Pick", taskId: task.id },
    };
  return {
    ...base,
    title: task.title,
    meta: task.detail || "Waiting for you",
    action: { kind: "open-task", label: "Open", taskId: task.id },
  };
}

function pullRequestNeed(pr) {
  const base = { key: `pr:${pr.url}`, ...prFields(pr), title: prTitle(pr), at: Date.parse(pr.updatedAt) || 0 };
  const number = `#${pr.number}`;
  if (pr.mergeable === "CONFLICTING") return { ...base, meta: `${number} · has conflicts`, action: prAction(pr, "open-pr", "Open") };
  if (pr.reviewDecision === "CHANGES_REQUESTED") return { ...base, meta: `${number} · changes requested`, action: prAction(pr, "open-pr", "Open") };
  if (pr.checks?.state === "fail") return { ...base, meta: `${number} · checks failing`, action: prAction(pr, "open-pr", "Open") };
  if (pullRequestReady(pr)) {
    return { ...base, meta: `${number} · ${pr.checks?.state === "pass" ? "checks passed" : "approved"}`, action: mergeAction(pr) };
  }
  return null;
}

const given = (requests, url) =>
  requests.some((text) =>
    text
      .split(url)
      .slice(1)
      .some((after) => !/^[\w-]/.test(after)),
  );

function queueItems({ linear, github, reviews, requests }) {
  const issues = linear
    .filter((issue) => !given(requests, issue.url))
    .sort((a, b) => (a.priority || 5) - (b.priority || 5))
    .map((issue) => ({
      key: `linear:${issue.url}`,
      projectPath: null,
      projectName: issue.projectName || issue.key.split("-")[0],
      source: "linear",
      title: issue.title,
      meta: `${issue.key} · Linear`,
      ...(PRIORITY_TAGS[issue.priority] ? { tag: PRIORITY_TAGS[issue.priority] } : {}),
      url: issue.url,
      action: { kind: "give", label: "Give to Angelo", url: issue.url, prompt: `Work on Linear issue ${issue.key}: ${issue.title}\n${issue.url}` },
    }));
  const tickets = github
    .filter((issue) => !given(requests, issue.url))
    .map((issue) => ({
      key: `github:${issue.url}`,
      projectPath: issue.projectPath,
      projectName: issue.projectName,
      source: "github",
      title: issue.title,
      meta: `#${issue.number} · GitHub`,
      url: issue.url,
      action: {
        kind: "give",
        label: "Give to Angelo",
        url: issue.url,
        prompt: `In ${issue.projectName}, fix GitHub issue #${issue.number}: ${issue.title}\n${issue.url}`,
      },
    }));
  const asked = reviews.map((pr) => ({
    key: `review:${pr.url}`,
    ...prFields(pr),
    title: prTitle(pr),
    meta: `#${pr.number}${pr.author?.login ? ` · from ${pr.author.login}` : ""}`,
    action: prAction(pr, "open-pr", "Review"),
  }));
  return [...issues, ...tickets, ...asked];
}

function workingItems({ tasks, routines, pullRequests, now }) {
  const running = tasks
    .filter((task) => task.column === "running")
    .map((task) => ({
      key: `task:${task.id}`,
      projectPath: task.projectPath ?? null,
      taskId: task.id,
      title: task.title,
      meta: [task.detail, task.since ? todayAgo(task.since, now) : null].filter(Boolean).join(" · ") || "Starting",
    }));
  const byUrl = new Map(pullRequests.map((pr) => [pr.url, pr]));
  const watching = routines.filter(angeloWatch).map((routine) => {
    const pr = byUrl.get(routine.trigger.url);
    const left = pr?.checks?.running
      ? `${pr.checks.running} ${pr.checks.running === 1 ? "check" : "checks"} left`
      : pr?.reviewDecision === "APPROVED"
        ? "Approved"
        : pr && pullRequestReady(pr)
          ? "Checks passed"
          : "Waiting for review";
    return {
      key: `watch:${routine.id}`,
      ...(pr ? prFields(pr) : { projectPath: null }),
      title: `Watching #${routine.trigger.number} until it merges`,
      meta: left,
      url: routine.trigger.url,
    };
  });
  const scheduled = routines
    .filter(
      (routine) =>
        routine.target?.kind === "orchestrator" &&
        routine.trigger?.kind !== "pull-request" &&
        routine.enabled !== false &&
        routine.nextRunAt &&
        !routine.completedAt,
    )
    .sort((a, b) => a.nextRunAt - b.nextRunAt)
    .slice(0, 1)
    .map((routine) => ({ key: `routine:${routine.id}`, projectPath: null, title: routine.name, meta: nextRunText(routine.nextRunAt, now), idle: true }));
  return [...running, ...watching, ...scheduled];
}

function doneItems({ tasks, merged, now }) {
  const finished = tasks
    .filter((task) => task.column === "done" && sameDay(task.doneAt, now))
    .map((task) => ({ key: `task:${task.id}`, projectPath: task.projectPath ?? null, taskId: task.id, title: task.title, at: task.doneAt }));
  const prs = merged
    .filter((pr) => sameDay(Date.parse(pr.mergedAt), now))
    .map((pr) => ({
      key: `pr:${pr.url}`,
      ...prFields(pr),
      title: `Merged ${plainTitle(pr.title)}, #${pr.number}`,
      at: Date.parse(pr.mergedAt),
    }));
  return [...finished, ...prs].sort((a, b) => b.at - a.at);
}

/**
 * Today: what needs the owner, what they could hand Angelo, what Angelo is on and what got done today. Pure: each app maps
 * its own Board tasks, PR list, assigned issues and Angelo's Routines in. `requests` are Angelo's task requests, so an
 * issue already given to Angelo leaves Your queue. `project` keeps one Project's rows (rows without one drop out).
 */
export function todaySections({ tasks = [], pullRequests = [], linear = [], github = [], routines = [], requests = [], project = null, now }) {
  if (project) {
    pullRequests = pullRequests.map((pr) => {
      const selected = pr.projects?.find((entry) => entry.path === project);
      return selected && selected !== prProject(pr) ? { ...pr, projects: [selected, ...pr.projects.filter((entry) => entry !== selected)] } : pr;
    });
  }
  const open = pullRequests.filter((pr) => pr.state === "OPEN" && !pr.isDraft);
  const watched = new Set(routines.filter(angeloWatch).map((routine) => routine.trigger.url));
  const taskNeeds = tasks.filter((task) => task.column === "needs").map((task) => taskNeed(task, now));
  const prNeeds = open
    .filter((pr) => pr.authored && !watched.has(pr.url))
    .map(pullRequestNeed)
    .filter(Boolean);
  const reviews = open.filter((pr) => pr.reviewRequested && !pr.authored);
  const merged = pullRequests.filter((pr) => pr.state === "MERGED" && pr.authored && pr.mergedAt);
  const keep = (item) => !project || item.projectPath === project;
  return {
    needs: [...taskNeeds.sort((a, b) => a.at - b.at), ...prNeeds.sort((a, b) => a.at - b.at)].filter(keep),
    queue: queueItems({ linear, github, reviews, requests }).filter(keep),
    working: workingItems({ tasks, routines, pullRequests: open, now }).filter(keep),
    done: doneItems({ tasks, merged, now }).filter(keep),
  };
}

const CLOSED_LINEAR = new Set(["completed", "canceled"]);

/** The open issues assigned to the owner in every connected Linear workspace, none when Linear is off or disconnected, or null when they couldn't be read. `read` lists one workspace's, the last used without an id. */
export async function readTodayLinear(read) {
  const quiet = async (workspace) => {
    const result = await Promise.resolve()
      .then(() => read(workspace))
      .catch(() => null);
    if (result?.notConnected || (result?.error && result.workspace)) return { ...result, issues: [] };
    return Array.isArray(result?.issues) ? result : null;
  };
  const first = await quiet();
  if (!first) return null;
  const others = (first.workspaces ?? []).filter(({ id }) => id !== first.workspace);
  const secondary = await Promise.all(
    others.map(async ({ id }) => {
      const list = await quiet(id);
      return list?.workspace === id ? list : null;
    }),
  );
  const lists = [first, ...secondary];
  const items = lists
    .flatMap((list) => list?.issues ?? [])
    .filter(({ state }) => !CLOSED_LINEAR.has(state?.type))
    .map(({ key, title, url, priority, projectName }) => ({ key, title, url, ...(projectName ? { projectName } : {}), ...(priority ? { priority } : {}) }));
  const complete = lists.every((list, i) => {
    if (list?.notConnected) return i === 0 && !list.workspace;
    return list?.today;
  });
  if (lists.some((list) => !list || ((list.error || list.notConnected) && list.workspace))) return { items, complete: false, failure: "workspace" };
  return { items, complete };
}

/** One Project's open GitHub issues assigned to the owner, from `github:issues`. */
export function todayGithub(result, { path, name }) {
  if (!Array.isArray(result?.issues)) return [];
  return result.issues
    .filter(({ state }) => !state || state === "open")
    .map(({ number, title, url }) => ({ projectPath: path, projectName: name ?? path.split("/").pop() ?? path, number, title, url }));
}

export function todayDestination(item, openOnGithub) {
  if (item.taskId) return { kind: "task", id: item.taskId };
  if (!item.url || !/^https?:\/\//i.test(item.url)) return null;
  if (openOnGithub && /^https:\/\/github\.com\//i.test(item.url)) return { kind: "external", url: item.url };
  if (item.pr) return { kind: "pr", pr: item.pr };
  return { kind: "browser", url: item.url };
}

export function todayIsClear(sections, loading, unavailable) {
  return Object.entries(sections).every(([key, rows]) => !rows.length && !loading[key] && !unavailable[key]);
}

export const todayEmpty = {
  needs: "You’re all caught up",
  queue: "No issues or reviews waiting",
  working: "No tasks in progress",
  done: "Nothing finished yet",
  unavailable: "Temporarily unavailable",
  title: "You’re all caught up",
  detail: "Tasks, issues and reviews appear here.",
};

export const todaySky = {
  clouds: "M12 60h45m-39 0a9 9 0 0 1 10-10 13 13 0 0 1 25 3 7 7 0 0 1 7 7h7M29 67h14M153 42h47m-41 0a7 7 0 0 1 7-7 11 11 0 0 1 21-2 9 9 0 0 1 10 9M178 49h11",
  stars: "M68 11q0 8 7 8-7 0-7 8 0-8-7-8 7 0 7-8ZM161 61q0 7 6 7-6 0-6 7 0-7-6-7 6 0 6-7ZM142 5q0 5 5 5-5 0-5 5 0-5-5-5 5 0 5-5Z",
  dots: "M44 27h.1M74 76h.1M184 63h.1M155 26h.1M139 81h.1",
};

export function todayLoading({ pullRequests, github, linear, routines, openOnly }) {
  return { needs: pullRequests || routines, queue: pullRequests || github || linear, working: pullRequests || routines, done: pullRequests && !openOnly };
}

export function todayActivity(done, linearCount, unavailable = {}) {
  const merged = unavailable.pullRequests && !unavailable.openOnly ? null : done.filter((item) => item.pr).length;
  const linear = unavailable.linear ? null : linearCount;
  const max = Math.max(1, merged ?? 0, linear ?? 0);
  const bar = (label, count) => ({ label, count, percent: (100 * (count ?? 0)) / max });
  const bars = [bar("My PRs merged today", merged)];
  if (linearCount !== null) bars.push(bar("Open Linear issues", linear));
  return bars;
}

export async function readTodayPullRequests(read, now) {
  const updatedSince = startOfDay(now);
  const quiet = async (request) => {
    try {
      return await read(request);
    } catch {
      return null;
    }
  };
  const [open, merged] = await Promise.all([quiet({ state: "open" }), quiet({ state: "merged", updatedSince })]);
  const valid = (list) => Array.isArray(list?.items) && !list.errors?.length && !list.refreshFailed;
  const items = [...(open?.items ?? []), ...(merged?.items ?? [])];
  if (!valid(merged) || merged.coveredSince === null) return { items, complete: false, failure: "read" };
  const complete = merged.coveredSince === updatedSince;
  if (!valid(open)) return { items, complete: false, failure: complete ? "open" : "read" };
  return { items, complete };
}

export function todayFeed(previous, result) {
  if (result && !result.failure) return result;
  if (result?.failure === "open") {
    const baseline = !previous || previous.failure === "read" ? result : previous;
    const open = baseline.items.filter((item) => item.state === "OPEN");
    const merged = result.items.filter((item) => item.state === "MERGED");
    const mergedUrls = new Set(merged.map((item) => item.url));
    return { ...result, items: [...open.filter((item) => !mergedUrls.has(item.url)), ...merged] };
  }
  if (!previous || previous.failure === "read" || previous.failure === "workspace")
    return result ?? previous ?? { items: [], complete: false, failure: "read" };
  if (result?.failure === "workspace") {
    const previousUrls = new Set(previous.items.map((item) => item.url));
    return { items: result.items.filter((item) => previousUrls.has(item.url)), complete: false };
  }
  return { items: previous.items, complete: false };
}
