const GAP_MS = 15 * 60_000;
const DAY_MS = 86_400_000;

/** What the working line cycles through while the Orchestrator reads a message. */
export const WORKING_STEPS = Object.freeze(["Reading your message…", "Checking your Projects…", "Picking the Project and model…", "Writing the brief…"]);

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

/** The conversation as rows: a time line before the first message and after any 15 minute gap, then each message. */
export function threadRows(messages, now = Date.now(), locale = undefined) {
  const rows = [];
  let last = null;
  for (const message of messages) {
    if (last === null || message.at - last >= GAP_MS) rows.push({ type: "time", key: `time-${message.id}`, label: threadTimeLabel(message.at, now, locale) });
    rows.push({ type: "message", key: message.id, message });
    last = message.at;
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
