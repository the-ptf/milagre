const fs = require("node:fs");

function exportRoutines(source, destination) {
  if (!source || !destination) throw new Error("Provide the current routines.json and a new output path.");
  const state = JSON.parse(fs.readFileSync(source, "utf8"));
  if (state.version !== 2 || !Array.isArray(state.routines) || !state.runs) throw new Error("Expected a version 2 Routine store.");
  if (Object.values(state.runs).some((runs) => runs.some((run) => run.status === "running"))) throw new Error("Finish active Runs before exporting.");
  const stopped = [];
  for (const routine of state.routines) {
    if (!routine.angelo) continue;
    if (routine.trigger.kind !== "pull-request") throw new Error("Unexpected Angelo Routine.");
    delete routine.angelo;
    if (routine.completedAt) continue;
    routine.enabled = false;
    routine.completedAt = Date.now();
    routine.completedReason = "downgrade";
    routine.updatedAt = routine.completedAt;
    routine.nextRunAt = null;
    delete state.queues?.[routine.id];
    delete state.seen?.[routine.id];
    delete state.pullRequests?.[routine.id];
    stopped.push(routine.id);
  }
  state.version = 1;
  fs.writeFileSync(destination, JSON.stringify(state), { flag: "wx", mode: 0o600 });
  return stopped;
}

if (require.main === module) {
  const stopped = exportRoutines(process.argv[2], process.argv[3]);
  console.log(`Exported version 1. Ended ${stopped.length} Angelo watches in the copy.`);
}

module.exports = { exportRoutines };
