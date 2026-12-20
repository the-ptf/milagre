const { fillTemplate, flattenSteps, testCondition } = require("@milagre/shared/routine-flows");

/** Whether a loop step goes back, and which steps to run again. `max` counts returns; null stops only a simulation, after one. */
function takeLoop(flow, step, state, vals) {
  const loops = state.loops ?? 0;
  const again = testCondition(step, vals);
  if (!again) return { jump: false, loops, summary: loops ? `Went back ${loops === 1 ? "once" : `${loops} times`}, then continued` : "Continued" };
  if (loops >= (step.max ?? (flow.dryRun ? 1 : Infinity))) return { jump: false, loops, summary: `Stopped after ${loops}` };
  const flat = flattenSteps(flow.steps);
  const from = flat.findIndex((entry) => entry.step.id === step.to);
  const here = flat.findIndex((entry) => entry.step.id === step.id);
  if (from < 0 || here < 0 || from >= here) return { jump: false, loops, summary: "Continued" };
  return { jump: true, loops: loops + 1, clear: flat.slice(from, here).map((entry) => entry.step.id) };
}

/** One step of a flow Run. `"continue"` keeps walking; `"return"` waits for a turn, an approval or a wait. */
async function dispatchStep(ctx) {
  const { next, flow, state, at, runId, run, routine, values, setStep, update, startAgent, ask, wait, runAction, askPullRequest } = ctx;
  switch (next.kind) {
    case "if": {
      const taken = testCondition(next, values()) ? "yes" : "otherwise";
      setStep(runId, next.id, { status: "done", startedAt: at, endedAt: at, taken, summary: taken === "yes" ? "Took Yes" : "Took Otherwise" });
      return "continue";
    }
    case "loop": {
      const decision = takeLoop(flow, next, state, values());
      if (!decision.jump) {
        setStep(runId, next.id, { status: "done", startedAt: state.startedAt ?? at, endedAt: at, loops: decision.loops, summary: decision.summary });
        return "continue";
      }
      update(runId, (current) => {
        if (!current) return false;
        for (const id of decision.clear) {
          const { output, summary } = current.state[id] ?? {};
          if (flow.dryRun && output) current.state[id] = { status: "pending", output, summary };
          else delete current.state[id];
        }
        current.state[next.id] = { status: "pending", loops: decision.loops };
      });
      return "continue";
    }
    case "agent":
      if (flow.dryRun) {
        setStep(runId, next.id, { status: "skipped", startedAt: at, endedAt: at, summary: state.summary ?? "Simulated without running an agent" });
        return "continue";
      }
      await startAgent(routine, run, next, state);
      return "return";
    case "ask":
      if (flow.dryRun) {
        setStep(runId, next.id, { status: "done", startedAt: at, endedAt: at, summary: "Passed by itself in a test run" });
        return "continue";
      }
      ask(routine, run, next, fillTemplate(next.message, values()));
      return "return";
    case "wait":
      if (flow.dryRun) {
        setStep(runId, next.id, { status: "skipped", startedAt: at, endedAt: at, summary: "Wait skipped in simulation" });
        return "continue";
      }
      wait(run, next);
      return "return";
    case "pull-request":
      if (flow.dryRun) {
        setStep(runId, next.id, { status: "skipped", startedAt: at, endedAt: at, summary: "Skipped in a test run" });
        return "continue";
      }
      if (next.askFirst && state.approval?.decision !== "approved") {
        await askPullRequest(routine, run, next);
        return "return";
      }
      await runAction(routine, run, next, state);
      return "continue";
    case "linear-comment":
      if (flow.dryRun) {
        setStep(runId, next.id, { status: "skipped", startedAt: at, endedAt: at, summary: "Skipped in a test run" });
        return "continue";
      }
      await runAction(routine, run, next, state);
      return "continue";
    default:
      throw new Error(`Unknown step type ${next.kind}`);
  }
}

module.exports = { dispatchStep };
