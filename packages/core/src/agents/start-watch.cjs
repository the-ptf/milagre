const { randomUUID } = require("node:crypto");

const SLOW_START_MS = 10_000;
const START_LIMIT_MS = 5 * 60_000;

const span = (ms) => (ms >= 60_000 ? `${Math.round(ms / 60_000)} minutes` : `${Math.round(ms / 1000)} seconds`);

function startTimedOut(name, resuming, limitMs) {
  const what = resuming ? "load this conversation" : "start";
  return Object.assign(
    new Error(
      `${name} didn't ${what} within ${span(limitMs)}, so Milagre stopped waiting. Send your message again to retry; if it happens again, start a new Chat.`,
    ),
    { startTimedOut: true, notice: true },
  );
}

/**
 * Waits for an agent to start, or to load the conversation it resumes. Past `slowMs` the Chat shows a step saying what
 * it waits for; past `limitMs` the wait rejects with `startTimedOut`, and the caller ends the turn and stops the agent.
 */
function watchStart(starting, { emit, name, resuming, slowMs = SLOW_START_MS, limitMs = START_LIMIT_MS }) {
  const id = `agent-start-${randomUUID()}`;
  const startedAt = Date.now();
  let visible = false;
  const shown = setTimeout(() => {
    visible = true;
    const title = resuming ? `Waiting for ${name} to load this conversation` : `Waiting for ${name} to start`;
    emit({ type: "step-started", step: { id, kind: "other", title, startedAt } });
  }, slowMs);
  let expired;
  const limit = new Promise((_resolve, reject) => {
    expired = setTimeout(() => reject(startTimedOut(name, resuming, limitMs)), limitMs);
  });
  const settle = (status) => {
    clearTimeout(shown);
    clearTimeout(expired);
    if (!visible) return;
    const endedAt = Date.now();
    const title = status === "done" ? (resuming ? `Loaded this conversation in ${name}` : `Started ${name}`) : undefined;
    emit({ type: "step-completed", id, status, ...(title ? { title } : {}), endedAt, durationMs: endedAt - startedAt });
  };
  return Promise.race([starting, limit]).then(
    (value) => {
      settle("done");
      return value;
    },
    (error) => {
      settle("failed");
      throw error;
    },
  );
}

module.exports = { watchStart, SLOW_START_MS, START_LIMIT_MS };
