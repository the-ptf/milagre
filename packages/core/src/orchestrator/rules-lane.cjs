const { validationFixPrompt } = require("@milagre/shared/validation");

const FIX_ROUNDS = 1;

const FIX_NOTE = "Fix the work itself: don't change the checks, tests, lint rules or CI to make them pass. Then end your turn; Angelo runs the checks again.";

/**
 * A task's rule checks run with the Project's validation commands after each of its turns. Results come only from exit
 * codes. A failure wakes the agent once with the output; failing again puts the task in Needs you.
 */
function createRulesLane({ store, taskFor, messageTask, block }) {
  return {
    /**
     * The task's rule checks Angelo may run itself, as validation commands from the Worktree root: all of them once the
     * owner approved the card, otherwise only those that are one of the Project's own commands. The rest stay advisory.
     */
    commands(chatId, projectCommands = []) {
      const task = taskFor(chatId);
      if (!task || task.remoteTaskId) return [];
      const trusted = new Set(projectCommands.map((command) => command.command.trim()));
      return (task.checks ?? [])
        .filter((check) => check.kind === "rule" && (task.rulesApproved || trusted.has(check.text)))
        .map((check) => ({ name: `Check: ${check.text.split(/\s+/)[0]}`, command: check.text, cwd: "" }));
    },
    async finished(chatId, final) {
      const task = taskFor(chatId);
      if (!task || final?.status !== "failed" || final.stale) return;
      const rounds = task.fixRounds ?? 0;
      if (rounds < FIX_ROUNDS) {
        store.updateTask(task.id, () => ({ fixRounds: rounds + 1 }));
        await messageTask(task.id, `Angelo checked your work and it isn't done yet. ${validationFixPrompt(final)}\n\n${FIX_NOTE}`);
        return;
      }
      const failed = final.results.filter((result) => result.status === "failed").length;
      await block(chatId, `${failed === 1 ? "A check still fails" : `${failed} checks still fail`} after a fix round. The output is in the Chat.`);
    },
  };
}

module.exports = { createRulesLane, FIX_ROUNDS };
