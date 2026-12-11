const path = require("node:path");
const { outsideGrant, widenedGrant } = require("./execution-grant.cjs");

/**
 * An MCP execution handoff routed to a Project outside the grant of the Chat that sent it: that Chat's owner approves on
 * a card there, and the task goes on with the grant widened to that Project, once however many paths reach it.
 */
function createTaskAccess({ store, projectName = async (projectPath) => path.basename(projectPath) }) {
  const asks = new Map();
  const asking = new Map();

  async function askFor(taskId, projectPath, ask) {
    store.updateTask(taskId, () => ({ state: "routing", step: "access" }));
    try {
      await ask(projectPath, store.task(taskId));
    } catch (error) {
      asks.delete(taskId);
      store.updateTask(taskId, () => ({ step: null }));
      const name = await projectName(projectPath).catch(() => null);
      throw new Error(`The Chat that sent it can't reach ${name ?? path.basename(projectPath)}: ${error?.message ?? error}`, { cause: error });
    }
    store.updateTask(taskId, (task) => ({ step: null, executionGrant: widenedGrant(task.executionGrant, projectPath) }));
  }

  /** Resolves once the task may run in `projectPath`; rejects when the owner declines. Without an ask, the grant check refuses it later. */
  function allow(taskId, projectPath) {
    const task = store.task(taskId);
    const ask = asks.get(taskId);
    if (!task || !projectPath || !ask || !outsideGrant(task.executionGrant, projectPath)) return Promise.resolve();
    const key = `${taskId}\0${projectPath}`;
    if (!asking.has(key))
      asking.set(
        key,
        askFor(taskId, projectPath, ask).finally(() => asking.delete(key)),
      );
    return asking.get(key);
  }

  return {
    allow,
    bind: (taskId, ask) => (typeof ask === "function" ? asks.set(taskId, ask) : asks.delete(taskId)),
    forget: (taskId) => asks.delete(taskId),
  };
}

module.exports = { createTaskAccess };
