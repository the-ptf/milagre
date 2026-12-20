const { linearPrompt, schedulePrompt } = require("./scheduler.cjs");
const { skillPrompt } = require("./skill-trigger.cjs");
const { webhookPrompt } = require("./webhook.cjs");

const WEBHOOK_LATER = "Webhook Routines arrive in a later update.";

/** A Run's first message: the Routine's prompt filled in with the webhook delivery, the Linear issue and comment, or the time it ran. */
function runPrompt(routine, run, at, delivery) {
  const event = run.event;
  if (event?.kind === "webhook") {
    if (!delivery) throw new Error("The webhook delivery is no longer on this Mac.");
    return webhookPrompt(routine.prompt, delivery);
  }
  if (event?.kind === "skill") return skillPrompt(routine.prompt, event);
  if (routine.trigger.kind === "skill") return skillPrompt(routine.prompt, { name: routine.trigger.name, text: "" });
  if (routine.trigger.kind === "webhook") throw new Error(WEBHOOK_LATER);
  if (event?.kind === "linear")
    return linearPrompt(routine.prompt, event.issue, event.change === "comment" ? event.comment : undefined, routine.trigger.workspace);
  return schedulePrompt(routine.prompt, at, routine.trigger.timezone);
}

/** Runs of Angelo's Routines become Angelo tasks. The Orchestrator registers after Routines start, so a Run before then fails. */
function createOrchestratorRuns() {
  let send = null;
  return {
    use(next) {
      send = typeof next === "function" ? next : null;
    },
    start(routine, run, body) {
      if (!send) throw new Error("Angelo isn't ready on this computer yet.");
      return send(body, { routineId: routine.id, runId: run.id, name: routine.name, permissionMode: routine.permissionMode, createdBy: routine.createdBy });
    },
  };
}

module.exports = { createOrchestratorRuns, runPrompt };
