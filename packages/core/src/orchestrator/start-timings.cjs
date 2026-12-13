const { createCallTimings } = require("./call-timings.cjs");

const FIRST_ACTIVITY = new Set(["step-started", "text-delta", "turn-completed", "turn-failed"]);
const HELD = 50;

const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

/** How long each phase of a task's start took, logged once its agent first does something, so a slow start in the host log names the phase that cost it. */
function createStartTimings({ now, log = (line) => console.info(line) }) {
  const tasks = new Map();

  function enter(taskId, phase) {
    const at = now();
    const entry = tasks.get(taskId);
    if (!entry) {
      if (tasks.size >= HELD) tasks.delete(tasks.keys().next().value);
      tasks.set(taskId, { from: at, at, phase, phases: [], chatKey: null });
      return;
    }
    entry.phases.push([entry.phase, at - entry.at]);
    Object.assign(entry, { at, phase });
  }

  function finish(taskId, outcome) {
    if (!tasks.has(taskId)) return;
    enter(taskId, null);
    const entry = tasks.get(taskId);
    tasks.delete(taskId);
    const phases = entry.phases.map(([phase, ms]) => `${phase} ${seconds(ms)}`).join(", ");
    log(`[orchestrator] task ${taskId} ${outcome} ${seconds(entry.at - entry.from)} after its message (${phases})`);
  }

  const calls = createCallTimings({ now, log });

  return {
    calls,
    begin(taskId) {
      tasks.delete(taskId);
      enter(taskId, "context");
    },
    enter,
    /** The task's Chat, whose first event ends the timing; known before its prompt is sent, since the agent can answer before the send returns. */
    chat(taskId, chatKey) {
      const entry = tasks.get(taskId);
      if (entry) entry.chatKey = chatKey;
    },
    sent(taskId) {
      if (tasks.has(taskId)) enter(taskId, "first event");
    },
    failed: (taskId) => finish(taskId, "failed to start"),
    elsewhere: (taskId, computer) => finish(taskId, `went to ${computer}`),
    observe(chatKey, event) {
      calls.observe(chatKey, event);
      if (!FIRST_ACTIVITY.has(event?.type)) return;
      for (const [taskId, entry] of tasks) if (entry.chatKey === chatKey) return finish(taskId, "started");
    },
  };
}

module.exports = { createStartTimings };
