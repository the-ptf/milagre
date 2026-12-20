import { providerName } from "./providers.mjs";

const GAP_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

/** What the working line says before the Orchestrator reports what it is doing. */
export const WORKING_FIRST = "Reading your message…";
/** What the working line says while the router model decides what a message asks for. */
export const WORKING_DECIDING = "Deciding what to do with it…";
/** What the working line says while a task is being placed. */
export const WORKING_PLACING = "Starting the task…";
/** What a task's card says before its route is decided. */
export const WORKING_ROUTING = "Picking the Project, model and account…";

const STEP_LABELS = {
  access: "Waiting for approval in the Chat that sent it…",
  computer: "Checking which computer has room…",
  account: "Picking the model and account…",
  worktree: "Making the Worktree…",
  chat: "Opening the Chat…",
};

const trimmed = (text, max = 80) => {
  const plain = String(text ?? "")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
};

/** What starting a task is doing right now, or null before its route is decided and once it has started. */
export function startingStatus(task) {
  if (task?.state !== "routing") return null;
  if (task.computer) return `Starting on ${task.computer}…`;
  return STEP_LABELS[task.step] ?? null;
}

/** What the working line says: the waiting message's status, else a plain first line for a message, or the step of a task being placed. */
export function workingStatus(pending, placing = null) {
  if (pending?.status) return pending.status;
  if (pending || !placing) return WORKING_FIRST;
  return startingStatus(placing) ?? WORKING_PLACING;
}

/** How many of a new agent's first steps the working line follows before the task card alone shows it working. */
const OPENING_STEPS = 3;

/**
 * A started task's agent before it writes anything: what it is doing, else that it is starting (also before its run
 * reaches this app); null once it writes, is past its first steps, or its turn has ended. A run without steps is a
 * phone's summary of a Chat it hasn't opened, which can't say, so the task card alone shows it working.
 */
export function agentOpening(task, run, session = null) {
  if (task?.state !== "started" || (run && !Array.isArray(run.steps))) return null;
  if (run?.text?.trim() || (run?.steps.length ?? 0) > OPENING_STEPS) return null;
  if (!run && session?.summary?.lastOutcome) return null;
  const step = run?.steps?.at(-1);
  return (step ? stepStatus(step) : null) ?? `Starting ${providerName(task.provider ?? "claude")}…`;
}

/** The task the thread's last message started, while nothing has been said after it. */
export function lastStarted(messages) {
  const last = messages.at(-1);
  return last?.role === "event" && last.kind === "started" ? last.taskId : null;
}

/**
 * Where each question Angelo asks before starting sits in the thread: after the last message row about its task, else
 * after the thread's last row of any kind, so it never drops out of the thread. Maps a row key to the tasks whose
 * question follows it, in task order.
 */
export function askedAfter(rows, tasks) {
  const after = new Map();
  for (const task of tasks) {
    if (task.state !== "needs-answer" || !task.question) continue;
    const anchor = rows.findLast((row) => row.type === "message" && row.message.taskId === task.id) ?? rows.at(-1);
    if (anchor) after.set(anchor.key, [...(after.get(anchor.key) ?? []), task.id]);
  }
  return after;
}

/**
 * The working line under the thread and since when: the message Angelo is reading, the task it is placing, else the
 * agent it just started until that agent writes. Null while nothing is happening, and on a call, which speaks instead.
 */
export function workingLine(pending, placing, opening = null) {
  if (pending?.call) return null;
  if (pending) return { since: pending.at, status: workingStatus(pending), messageId: pending.id };
  if (placing) return { since: placing.createdAt, status: workingStatus(null, placing) };
  return opening?.status ? { since: opening.task.createdAt, status: opening.status } : null;
}

/** A router line such as "Checking your calendar." as a working line: "Checking your calendar…". */
export function leadStatus(line) {
  const text = trimmed(line).replace(/[.!…]+$/, "");
  return text ? `${text}…` : null;
}

const SERVICE = (id) => id.replace(/_/g, " ").replace(/^\w/, (first) => first.toUpperCase());

const DOING = {
  check: "Checking",
  count: "Counting",
  fetch: "Fetching",
  find: "Finding",
  get: "Getting",
  list: "Listing",
  look: "Looking",
  read: "Reading",
  run: "Running",
  search: "Searching",
  show: "Showing",
  view: "Viewing",
};

/** A command's own description ("Check the Electron version") as what is happening: "Checking the Electron version…". */
function doing(description) {
  const [first = "", ...rest] = trimmed(description, 70).split(" ");
  const verb = DOING[first.toLowerCase()];
  return `${verb ? [verb, ...rest].join(" ") : [first, ...rest].join(" ")}…`;
}

/** A step the Orchestrator's own Chat started, as what it is doing now: "Read foo.ts" is "Reading foo.ts…". */
export function stepStatus(step) {
  const title = trimmed(step?.title, 200);
  if (step?.kind === "thinking") return "Thinking…";
  if (step?.kind === "shell" && typeof step.description === "string" && step.description.trim()) return doing(step.description);
  const used = /^Used (.+?) from (.+)$/.exec(title);
  if (used) {
    const [, tool, server] = used;
    const connector = server === "milagre" && tool.includes("__") ? tool.slice(0, tool.indexOf("__")) : server === "milagre" ? null : server;
    return connector ? `Using ${SERVICE(connector)}…` : "Checking Milagre…";
  }
  const rules = [
    [/^Searched the web for (.+)$/, (query) => `Searching the web for ${query}`],
    [/^Searched for (.+?)(?: in .+)?$/, (pattern) => `Searching for ${pattern}`],
    [/^Found files matching/, () => "Looking for files"],
    [/^Read (.+)$/, (file) => `Reading ${file}`],
    [/^Fetched /, () => "Opening a page"],
    [/^Ran /, () => "Running a command"],
  ];
  for (const [pattern, phrase] of rules) {
    const match = pattern.exec(title);
    if (match) return `${trimmed(phrase(match[1]), 70)}…`;
  }
  return title ? "Working on it…" : null;
}

function startOfDay(at) {
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/** "Today 10:42 AM", "Yesterday 9:01 PM" or "Nov 25, 9:01 PM", in the reader's locale. */
export function threadTimeLabel(at, now = Date.now(), locale = undefined) {
  const time = new Date(at).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY_MS);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  return `${new Date(at).toLocaleDateString(locale, { month: "short", day: "numeric" })}, ${time}`;
}

const isStart = (message) => message.role === "event" && message.kind === "started";
const aboutTask = (message) => message.role !== "user" && Boolean(message.taskId);
/** A task's message, or a result Angelo reported back after the turn moved on: it shows even while its call's row is folded. */
const ownRow = (message) => aboutTask(message) || message.report === true;

/** The latest unanswered choice, including spoken messages that the thread folds into a call row. */
export function openChoice(messages) {
  const last = messages.findLast((message) => (message.role === "user" && !message.routine) || (message.role === "bot" && message.choices?.length));
  return last?.role === "bot" ? last.id : null;
}

/**
 * The conversation as rows: a time line before the first message and after any 15 minute gap, then each message. A task
 * shows its start once: the "Started" line is dropped when its brief already says so, and starts in a row fold into one
 * `started` row. A call is one row; the tasks it starts and the results Angelo reports back later also get their own
 * rows after it, so a live call, whose row is hidden, still shows each the moment it lands.
 */
export function threadRows(messages, now = Date.now(), locale = undefined) {
  const briefed = new Set(messages.flatMap((message) => (message.role === "bot" && message.brief && message.taskId ? [message.taskId] : [])));
  const rows = [];
  const choice = openChoice(messages);
  let last = null;
  let open = null;
  for (const message of messages) {
    if (isStart(message) && briefed.has(message.taskId)) continue;
    const call = message.call ?? (open && message.role !== "user" ? open.call : null);
    const joins = call !== null && open?.call === call;
    if (joins) {
      open.messages.push(message);
      last = message.at;
      if (!ownRow(message) && message.id !== choice) continue;
    }
    if (last === null || message.at - last >= GAP_MS) rows.push({ type: "time", key: `time-${message.id}`, label: threadTimeLabel(message.at, now, locale) });
    last = message.at;
    const previous = rows.at(-1);
    if (!call) open = null;
    if (call && !joins) {
      rows.push((open = { type: "call", key: `call-${message.id}`, call, messages: [message] }));
      if (message.id !== choice) continue;
    }
    if (isStart(message) && previous?.type === "started") previous.messages.push(message);
    else if (isStart(message) && previous?.type === "message" && isStart(previous.message))
      rows[rows.length - 1] = { type: "started", key: `started-${previous.message.id}`, messages: [previous.message, message] };
    else rows.push({ type: "message", key: message.id, message });
  }
  return rows;
}

/** Whole seconds until a waiting task starts on its own, at least 1; null when it isn't waiting. */
export function startCountdown(task, now = Date.now()) {
  if (task?.state !== "waiting" || !Number.isFinite(task.startAt)) return null;
  return Math.max(1, Math.ceil((task.startAt - now) / 1000));
}

/** What a waiting task's countdown reads: the seconds left, or that it waits for Start now when it won't start on its own. */
export function startLabel(task, now = Date.now(), verb = "Starting in") {
  if (task?.state !== "waiting") return null;
  const left = startCountdown(task, now);
  return left === null ? "Waiting for you" : `${verb} ${left} s`;
}

/** The message the Orchestrator is still reading, if any: the working line shows under it. */
export function pendingMessage(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) if (messages[index].role === "user" && messages[index].pending) return messages[index];
  return null;
}

/** Done starts folded and shows this many rows until the owner asks for all of them. */
export const DONE_PREVIEW = 8;

/** Whether a task list section is open: the owner's last choice on this device, else every section but Done. */
export function sectionOpen(saved, column) {
  return typeof saved?.[column] === "boolean" ? saved[column] : column !== "done";
}

/** The device's saved open/closed sections from storage, keeping only true/false values. */
export function parseSections(text) {
  try {
    const value = JSON.parse(text ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(([, open]) => typeof open === "boolean"));
  } catch {
    return {};
  }
}

/**
 * Tasks that reached Done since the last look. Only a column read from settled data (the Chat and its pull requests
 * loaded) counts as where a task was, so opening the page while those still load never cheers for work done long ago.
 */
export function newlyDone(seen, items) {
  const next = new Map(seen);
  const done = [];
  for (const item of items) {
    if (!item.settled) continue;
    const was = seen.get(item.id);
    if (item.column === "done" && was !== undefined && was !== "done") done.push(item.id);
    next.set(item.id, item.column);
  }
  return { seen: next, done };
}

const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** The line for a run of finished tasks: "Merged Fix login" for one, "Merged 3 PRs", or "Merged 2 PRs · finished 1 task". */
export function cheerLabel(cheers) {
  if (cheers.length === 1) return `${cheers[0].merged ? "Merged" : "Finished"} ${cheers[0].title}`;
  const merged = cheers.filter((cheer) => cheer.merged).length;
  const finished = cheers.length - merged;
  if (!finished) return `Merged ${counted(merged, "PR", "PRs")}`;
  if (!merged) return `Finished ${counted(finished, "task", "tasks")}`;
  return `Merged ${counted(merged, "PR", "PRs")} · finished ${counted(finished, "task", "tasks")}`;
}

/** What the owner typed to Angelo, oldest first and each once, for ↑ in the composer. Calls, Routines and answers are left out. */
export function sentPrompts(messages, limit = 50) {
  const seen = new Set();
  const typed = [];
  for (let index = messages.length - 1; index >= 0 && typed.length < limit; index -= 1) {
    const message = messages[index];
    const text = message.role === "user" && message.kind === "text" && !message.call && !message.routine ? message.text.trim() : "";
    if (!text || seen.has(text)) continue;
    seen.add(text);
    typed.unshift(text);
  }
  return typed;
}

/** The skill a message to Angelo opens with, without its slash, or null. */
export function leadingSkill(text) {
  return /^\/([\w.:-]+)(?=\s|$)/.exec((text ?? "").trim())?.[1] ?? null;
}

export const WARM_WHILE_TYPING_MS = 10_000;

/** Warms Angelo's router while the owner types, at most every 10 s, so the message's routing skips the model's start-up. */
export function warmWhileTyping(warm, now = Date.now) {
  let at = -Infinity;
  return (text) => {
    if (!text?.trim() || now() - at < WARM_WHILE_TYPING_MS) return;
    at = now();
    warm();
  };
}
