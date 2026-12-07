const { callerMode, raisesMode } = require("../agents/permissions.cjs");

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

function assertExecutionGrant(task, projectPath) {
  const grant = task.executionGrant;
  if (!grant) return;
  if (grant.projectPaths !== "*" && !grant.projectPaths.includes(projectPath))
    throw new Error("Project is outside the originating MCP grant. The owner must grant access before dispatching a new execution task.");
  if (raisesMode(task.permissionMode, grant.permissionMode))
    throw new Error("Execution exceeds the originating MCP permission mode. The owner must approve a higher mode before dispatching a new task.");
}

module.exports = { executionGrant, executionMode, assertExecutionGrant };
