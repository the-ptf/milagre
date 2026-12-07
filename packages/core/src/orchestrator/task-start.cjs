const { roleById, taskOutcomePrompt } = require("@milagre/shared/orchestrator");
const { resolveAnalysis, analysisPrompt } = require("./analysis.cjs");
const { assertExecutionGrant } = require("./execution-grant.cjs");
const { withDoneWhen } = require("./checks.cjs");
const { memoryForTask } = require("./memory-learn.cjs");

/** The task as its agent gets it: the stored prompt with its done conditions as the last section. */
const withChecks = (task) => ({ ...task, prompt: withDoneWhen(task.prompt, task.checks) });

function withRole(prompt, role) {
  if (!role?.instructions) return prompt;
  return `${prompt}\n\n<role_instructions role="${role.name}">\n${role.instructions}\n</role_instructions>`;
}

/** A new Worktree for the task, else the Project folder when one can't be made. */
async function taskWorktree(ports, route) {
  try {
    return await ports.createWorktree(route.projectPath, route.title);
  } catch (error) {
    console.warn("[orchestrator] couldn't make a Worktree, using the Project folder:", error.message);
    return ports.projectWorktree(route.projectPath);
  }
}

/** Starts a routed task on this computer: its model and account, a Worktree, an empty Chat, then its prompt. Each step shows on the task while it runs. */
function createTaskStart({ store, ports, settings, accounts, imagesOf, timings }) {
  const step = (taskId, name) => {
    timings.enter(taskId, name);
    store.updateTask(taskId, () => ({ step: name }));
  };

  async function run(taskId, route) {
    const config = settings();
    const taskBeforeStart = store.task(taskId);
    assertExecutionGrant(taskBeforeStart, route.projectPath);
    const analysis = taskBeforeStart.analysis;
    if (analysis) await resolveAnalysis(analysis, ports.models, route.projectPath, true);
    const wanted = analysis ? { id: "research", name: "Analysis", ...analysis, effort: null, instructions: null } : roleById(config.roles, route.role);
    if (!wanted) throw new Error("No role has a model. Pick one in Settings › Church › Angelo.");
    const images = imagesOf(store.task(taskId));
    step(taskId, "account");
    const roomy = analysis
      ? { role: wanted, account: await accounts.chooseAccount(wanted.provider, route.projectPath), reason: "You chose this analysis model" }
      : await accounts.roleWithRoom(wanted, route.projectPath);
    if (analysis && roomy.account.limited)
      throw new Error(`${analysis.provider} is at its usage limit. Wait for it to reset or send a new analysis with another model.`);
    const { role, account } = roomy;
    step(taskId, "worktree");
    const worktreeId = await taskWorktree(ports, route);
    if (worktreeId === undefined || worktreeId === null) throw new Error("The Project folder is no longer in the Project.");
    step(taskId, "chat");
    const sessionId = await ports.emptyChat(route.projectPath, worktreeId, {
      title: route.title,
      orchestrator: { taskId, hidden: config.hideTaskChats, ...(account.accountId ? { accounts: { [role.provider]: account.accountId } } : {}) },
    });
    store.updateTask(taskId, () => ({
      state: "started",
      step: null,
      title: route.title,
      projectPath: route.projectPath,
      worktreeId: String(worktreeId),
      sessionId,
      role: role.id,
      provider: role.provider,
      model: role.model,
      effort: role.effort,
      accountId: account.accountId,
      computer: null,
      limit: null,
      reason: { ...taskBeforeStart.reason, project: route.reason ?? null, role: roomy.reason ?? route.roleReason ?? null, account: account.reason },
      error: null,
    }));
    timings.enter(taskId, "send");
    timings.chat(taskId, ports.chatKey(route.projectPath, sessionId));
    const task = withChecks(store.task(taskId));
    await ports.send({
      projectPath: route.projectPath,
      sessionId,
      worktreeId: String(worktreeId),
      provider: role.provider,
      model: role.model,
      ...(role.effort ? { effort: role.effort } : {}),
      permissionMode: task.permissionMode,
      body: task.prompt,
      prompt: `${analysis ? analysisPrompt(task.prompt) : withRole(task.prompt, role)}${memoryForTask(store.read().memory.notes, route.projectPath)}\n\n<task_outcome>\n${taskOutcomePrompt(task.outcome)}\n</task_outcome>`,
      images,
      files: [],
    });
    timings.sent(taskId);
    return store.task(taskId);
  }

  return async function start(taskId, route) {
    try {
      return await run(taskId, route);
    } catch (error) {
      timings.failed(taskId);
      throw error;
    }
  };
}

module.exports = { createTaskStart };
