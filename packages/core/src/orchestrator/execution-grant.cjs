const { callerMode, raisesMode } = require("../agents/permissions.cjs");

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

const outsideGrant = (grant, projectPath) => Boolean(grant) && grant.projectPaths !== "*" && !grant.projectPaths.includes(projectPath);

const widenedGrant = (grant, projectPath) => (outsideGrant(grant, projectPath) ? { ...grant, projectPaths: [...grant.projectPaths, projectPath] } : grant);

function assertExecutionGrant(task, projectPath) {
  const grant = task.executionGrant;
  if (!grant) return;
  if (outsideGrant(grant, projectPath)) throw new Error(OUTSIDE_GRANT);
  if (raisesMode(task.permissionMode, grant.permissionMode))
    throw new Error("Execution exceeds the originating MCP permission mode. The owner must approve a higher mode before dispatching a new task.");
}

module.exports = { executionGrant, executionMode, assertExecutionGrant, outsideGrant, widenedGrant };
