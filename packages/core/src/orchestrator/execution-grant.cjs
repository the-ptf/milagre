const { projectOfKey } = require("@milagre/shared/agent-runs");
const { callerMode, raisesMode } = require("../agents/permissions.cjs");

const MODES = { ask: true, auto: true, full: true };

const OUTSIDE_GRANT = "Project is outside the originating MCP grant. The owner must grant access before dispatching a new execution task.";

async function executionGrant(context, readMode, assertActive) {
  if (!context?.currentScope) throw new Error("Execution handoffs require the caller's MCP grant.");
  const permissionMode = context.caller ? callerMode(await readMode(context.caller)) : "ask";
  assertActive();
  const scope = context.currentScope();
  if (!scope?.capabilities?.includes("create")) throw new Error("The MCP grant does not allow creating tasks.");
  const projectPaths = scope.projectPaths === "*" ? "*" : [...(scope.projectPaths ?? [])];
  return { projectPaths, permissionMode };
}

function executionMode(mode, grant) {
  return grant && raisesMode(mode, grant.permissionMode) ? callerMode(grant.permissionMode) : mode;
}

/** The grant an agent-made Angelo Routine's Runs carry: the Projects and mode of the Chat that set it up (its saved mode when it has no live one), never more than the Routine's own mode. */
function routineGrant({ createdBy, permissionMode }, scopeForChat, savedModeOf) {
  if (createdBy?.kind !== "agent") return null;
  const fallback = { projectPaths: [projectOfKey(createdBy.chatId)], permissionMode: "ask" };
  let scope;
  try {
    scope = scopeForChat?.(createdBy.chatId, savedModeOf?.(createdBy.chatId) ?? "ask") ?? fallback;
  } catch {
    scope = fallback;
  }
  const ceiling = Object.hasOwn(MODES, permissionMode ?? "") ? { permissionMode } : null;
  return { projectPaths: scope.projectPaths === "*" ? "*" : [...scope.projectPaths], permissionMode: executionMode(callerMode(scope.permissionMode), ceiling) };
}

const outsideGrant = (grant, projectPath) => Boolean(grant) && grant.projectPaths !== "*" && !grant.projectPaths.includes(projectPath);

const widenedGrant = (grant, projectPath) => (outsideGrant(grant, projectPath) ? { ...grant, projectPaths: [...grant.projectPaths, projectPath] } : grant);

function assertExecutionGrant(task, projectPath) {
  const grant = task.executionGrant;
  if (!grant) return;
  if (outsideGrant(grant, projectPath)) throw new Error(OUTSIDE_GRANT);
  if (raisesMode(task.permissionMode, grant.permissionMode))
    throw new Error("Execution exceeds the originating MCP permission mode. The owner must approve a higher mode before dispatching a new task.");
}

function routineRuns(send, scopeForChat, loadChat) {
  return async (prompt, run) => {
    const creator = run.createdBy?.kind === "agent" ? await Promise.resolve(loadChat(run.createdBy.chatId)).catch(() => null) : null;
    return send(prompt, { ...run, executionGrant: routineGrant(run, scopeForChat, () => creator?.permissionMode) });
  };
}

module.exports = { executionGrant, executionMode, assertExecutionGrant, outsideGrant, routineGrant, routineRuns, widenedGrant };
