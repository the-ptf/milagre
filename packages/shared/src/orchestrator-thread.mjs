const GAP_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

/** What the working line says before the Orchestrator reports what it is doing. */
export const WORKING_FIRST = "Reading your message…";
/** What the working line says while a task is being placed. */
export const WORKING_PLACING = "Starting the task…";

const trimmed = (text, max = 80) => {
  const plain = String(text ?? "")
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain;
};

/** What the working line says: the waiting message's status, else a plain first line for a message or a task being placed. */
export function workingStatus(pending, placing = false) {
  return pending?.status ?? (pending || !placing ? WORKING_FIRST : WORKING_PLACING);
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

/**
 * The conversation as rows: a time line before the first message and after any 15 minute gap, then each message. A task
 * shows its start once: the "Started" line is dropped when its brief already says so, and starts in a row fold into one
 * `started` row.
 */
export function threadRows(messages, now = Date.now(), locale = undefined) {
  const briefed = new Set(messages.flatMap((message) => (message.role === "bot" && message.brief && message.taskId ? [message.taskId] : [])));
  const rows = [];
  let last = null;
  for (const message of messages) {
    if (isStart(message) && briefed.has(message.taskId)) continue;
    const before = rows.at(-1);
    const call = message.call ?? (before?.type === "call" && message.role !== "user" ? before.call : null);
    if (call && before?.type === "call" && before.call === call) {
      before.messages.push(message);
      last = message.at;
      continue;
    }
    if (last === null || message.at - last >= GAP_MS) rows.push({ type: "time", key: `time-${message.id}`, label: threadTimeLabel(message.at, now, locale) });
    last = message.at;
    const previous = rows.at(-1);
    if (call) rows.push({ type: "call", key: `call-${message.id}`, call, messages: [message] });
    else if (isStart(message) && previous?.type === "started") previous.messages.push(message);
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

/** The message the Orchestrator is still reading, if any: the working line shows under it. */
export function pendingMessage(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) if (messages[index].role === "user" && messages[index].pending) return messages[index];
  return null;
}

function series(times, now, days) {
  const today = startOfDay(now);
  const counts = Array.from({ length: days }, () => 0);
  for (const at of times) {
    const back = Math.round((today - startOfDay(at)) / DAY_MS);
    if (back >= 0 && back < days) counts[days - 1 - back] += 1;
  }
  return counts;
}

/**
 * The side panel's numbers from the board's cards, each `{ createdAt, doneAt, column, computer }`: tasks started and finished
 * today with a 7-day series ending today, how many wait in review, and how the last 7 days' tasks split across computers.
 */
export function orchestratorStats(cards, now = Date.now(), days = 7) {
  const started = series(
    cards.map((card) => card.createdAt).filter((at) => Number.isFinite(at) && at > 0),
    now,
    days,
  );
  const done = series(
    cards.map((card) => card.doneAt).filter((at) => Number.isFinite(at) && at > 0),
    now,
    days,
  );
  const since = startOfDay(now) - (days - 1) * DAY_MS;
  const recent = cards.filter((card) => Number.isFinite(card.createdAt) && card.createdAt >= since);
  const byName = new Map();
  for (const card of recent) byName.set(card.computer ?? null, (byName.get(card.computer ?? null) ?? 0) + 1);
  const computers = [...byName.entries()]
    .map(([name, count]) => ({ name, count, share: Math.round((count / recent.length) * 100) }))
    .sort((a, b) => b.count - a.count);
  return {
    started: { today: started.at(-1), series: started },
    done: { today: done.at(-1), series: done },
    review: cards.filter((card) => card.column === "review").length,
    needs: cards.filter((card) => card.column === "needs").length,
    computers,
  };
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
