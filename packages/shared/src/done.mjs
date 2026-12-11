const HOUR = 60 * 60 * 1000;

/** The retention choices in hours, in the order Settings lists them; 0 is Never. */
export const DONE_RETENTION_OPTIONS = Object.freeze([1, 8, 24, 72, 168, 0]);

export const DONE_DEFAULTS = Object.freeze({ retentionHours: 24 });

export function normalizeDoneSettings(value) {
  const hours = value && typeof value === "object" ? value.retentionHours : undefined;
  return { retentionHours: DONE_RETENTION_OPTIONS.includes(hours) ? hours : DONE_DEFAULTS.retentionHours };
}

export function retentionLabel(hours) {
  if (!hours) return "Never";
  if (hours === 168) return "1 week";
  if (hours % 24 === 0 && hours > 24) return `${hours / 24} days`;
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

export const isDone = (session) => Boolean(session?.done_at) && !session.archived;

/** Whether a Chat's last reply offers Done: still open, writable, and with no message queued to run. */
export const doneFromReply = (session) => Boolean(session) && !session.done_at && !session.archived && !session.readOnlyReason && !session.queued?.length;

/** When a Done Chat is archived, in ms; null when it never is (Never, or not Done). */
export function doneDueAt(session, retentionHours) {
  if (!isDone(session) || !retentionHours) return null;
  return session.done_at + retentionHours * HOUR;
}

export function doneDue(session, retentionHours, now = Date.now()) {
  const due = doneDueAt(session, retentionHours);
  return due !== null && due <= now;
}

/** The countdown a Done row shows until it is archived, as hours:minutes ("21:14", "0:42"); null when it never is. */
export function doneCountdown(session, retentionHours, now = Date.now()) {
  const due = doneDueAt(session, retentionHours);
  if (due === null) return null;
  const minutes = Math.min(retentionHours * 60, Math.max(0, Math.ceil((due - now) / 60_000)));
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
}

/** Whether `ancestor` is above `id` in its subchat chain. A loop in a broken chain stops where it repeats. */
function isBelow(id, ancestor, parentOf) {
  const seen = new Set([id]);
  for (let at = parentOf(id); at !== undefined && !seen.has(at); at = parentOf(at)) {
    if (at === ancestor) return true;
    seen.add(at);
  }
  return false;
}

/** The subchats under Chat `id`, at any depth, still open: moving a Chat to Done takes them with it. */
export function openSubchatsBelow(sessions, id) {
  const parentOf = (at) => sessions[at]?.parent;
  return Object.values(sessions).filter((session) => !session.archived && !session.done_at && isBelow(session.id, id, parentOf));
}

/** The subchats under Done Chat `id` that went to Done with it (same `done_at`): reopening it brings them back too. */
export function subchatsDoneWith(sessions, id) {
  const doneAt = sessions[id]?.done_at;
  const parentOf = (at) => sessions[at]?.parent;
  return doneAt ? Object.values(sessions).filter((session) => !session.archived && session.done_at === doneAt && isBelow(session.id, id, parentOf)) : [];
}

/**
 * The pending Done mark a Chat shows before the host answers: its own, else a mark on a Chat above it. Done above takes
 * an open subchat along; a reopen above brings back a subchat that went to Done with it (`doneAtOf` equal).
 */
export function familyDoneMark(id, parentOf, markOf, doneAtOf) {
  const own = markOf(id);
  if (own !== undefined) return own;
  const seen = new Set([id]);
  for (let at = parentOf(id); at !== undefined && !seen.has(at); at = parentOf(at)) {
    seen.add(at);
    const mark = markOf(at);
    if (mark) return mark;
    if (mark === null && doneAtOf(id) && doneAtOf(id) === doneAtOf(at)) return null;
  }
  return undefined;
}
