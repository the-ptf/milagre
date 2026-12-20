const { roleById, taskOutcomePrompt } = require("@milagre/shared/orchestrator");
const { resolveAnalysis, analysisPrompt } = require("./analysis.cjs");
const { assertExecutionGrant } = require("./execution-grant.cjs");
const { withDoneWhen } = require("./checks.cjs");
const { memoryForTask } = require("./memory-learn.cjs");
const { markExhausted } = require("./limits.cjs");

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

/** Retires the Chat a limited task leaves once its replacement exists; false, with the replacement archived, when the task moved on meanwhile. */
async function retireReplaced(ports, route, sessionId) {
  const { replaces } = route;
  if (replaces.current()) {
    try {
      await replaces.retire();
      return true;
    } catch (error) {
      await ports.archive(route.projectPath, sessionId).catch(() => {});
      throw error;
    }
  }
  await ports.archive(route.projectPath, sessionId).catch(() => {});
  return false;
}

/** Starts a routed task on this computer: its model and account, a Worktree, an empty Chat, then its prompt. Each step shows on the task while it runs. */
function createTaskStart({ store, ports, settings, access, accounts, imagesOf, timings, now, sendFirst }) {
  const step = (taskId, name) => {
    timings.enter(taskId, name);
    store.updateTask(taskId, () => ({ step: name }));
  };

  async function run(taskId, route) {
    const config = settings();
    await access.allow(taskId, route.projectPath);
    const taskBeforeStart = store.task(taskId);
    assertExecutionGrant(taskBeforeStart, route.projectPath);
    const analysis = taskBeforeStart.analysis;
    if (analysis) await resolveAnalysis(analysis, ports.models, route.projectPath, true);
    const wanted = route.room?.role ?? (analysis ? { id: "research", ...analysis } : roleById(config.roles, route.role));
    if (!wanted) throw new Error("No role has a model. Pick one in Settings › Church › Angelo.");
    const images = imagesOf(taskBeforeStart);
    step(taskId, "account");
    const room = route.room ?? (await accounts.roleWithRoom(wanted, route.projectPath, analysis));
    if (room.exhausted) throw new Error(markExhausted(store, taskId, room.exhausted, now()));
    const { role, account } = room;
    let worktreeId = route.worktreeId;
    if (worktreeId == null) {
      step(taskId, "worktree");
      worktreeId = taskBeforeStart.sourceChatId ? await ports.createWorktree(route.projectPath, route.title) : await taskWorktree(ports, route);
    }
    if (worktreeId === undefined || worktreeId === null) throw new Error("The Project folder is no longer in the Project.");
    step(taskId, "chat");
    const sessionId = await ports.emptyChat(route.projectPath, worktreeId, {
      title: route.title,
      orchestrator: { taskId, hidden: config.hideTaskChats, ...(account.accountId ? { accounts: { [role.provider]: account.accountId } } : {}) },
    });
    if (route.replaces && !(await retireReplaced(ports, route, sessionId))) return store.task(taskId);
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
      effort: role.effort ?? null,
      accountId: account.accountId,
      computer: null,
      limit: null,
      reason: {
        ...taskBeforeStart.reason,
        project: route.reason ?? null,
        role: room.reason ?? (analysis ? "You chose this analysis model" : (route.roleReason ?? null)),
        account: account.reason,
      },
      error: null,
    }));
    timings.enter(taskId, "send");
    const chatKey = ports.chatKey(route.projectPath, sessionId);
    timings.chat(taskId, chatKey);
    const task = withChecks(store.task(taskId));
    const request = {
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
      files: (task.videos ?? []).map((video) => video.path),
      ...(task.routine ? { startedByRoutine: true } : {}),
    };
    await sendFirst(chatKey, () => ports.send(request));
    access.forget(taskId);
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
