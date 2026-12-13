const PULL_REQUEST_RUNS = 1;
const COMMENT_MAX_WAIT_MS = 2 * 3600_000;

function issueNames(event) {
  const names = [];
  if (event.issue?.id) names.push(`id:${event.issue.id}`);
  if (event.issue?.key) names.push(`key:${event.issue.key}`);
  return names;
}

const slots = (routine, limit) => (routine.trigger.kind === "pull-request" ? Math.min(limit, PULL_REQUEST_RUNS) : limit);

function claimable(data, routine, at, limit) {
  const queue = data.queues[routine.id];
  if (!queue?.length || !routine.enabled || routine.completedAt) return false;
  const running = (data.runs[routine.id] ?? []).filter((run) => run.status === "running").length;
  if (routine.maxRuns !== undefined && routine.runCount >= routine.maxRuns && running === 0) return true;
  const room = Math.min(slots(routine, limit) - running, routine.maxRuns === undefined ? Infinity : routine.maxRuns - routine.runCount - running);
  if (routine.trigger.kind === "pull-request") return room > 0 && (queue[0].notBefore ?? 0) <= at;
  return queue.some(
    (item) =>
      (item.event.kind === "linear" && item.event.change === "comment" && at - item.enqueuedAt > COMMENT_MAX_WAIT_MS) ||
      (room > 0 && (item.notBefore ?? 0) <= at),
  );
}

function restoreQueuedRun(state, run, id, now, notBefore) {
  state.runs[run.routineId] = state.runs[run.routineId].filter((item) => item !== run);
  const enqueuedAt = run.scheduledFor ?? now();
  const queue = (state.queues[run.routineId] ??= []);
  let index = 0;
  while (index < queue.length && queue[index].notBefore !== undefined && queue[index].enqueuedAt <= enqueuedAt) index += 1;
  queue.splice(index, 0, { id: id(), event: run.event, enqueuedAt, notBefore });
}

module.exports = { COMMENT_MAX_WAIT_MS, claimable, issueNames, restoreQueuedRun, slots };
