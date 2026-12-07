const { checkProblem, normalizeBriefChecks } = require("@milagre/shared/orchestrator");

const HEADING = "Done when every check below holds.";

const ruleLine = (check) => (check.text.includes("\n") ? `- Rule:\n\`\`\`\n${check.text}\n\`\`\`` : `- Rule: \`${check.text}\``);

/** The prompt a task is sent with: its stored prompt, then its done conditions as the last section. */
function withDoneWhen(prompt, checks) {
  if (!checks?.length) return prompt;
  const lines = checks.map((check) =>
    check.kind === "rule"
      ? `${ruleLine(check)}${check.expect ? ` (${check.expect})` : ""}`
      : `- Look: ${check.text}${check.expect ? ` (${check.expect})` : ""}`,
  );
  return [
    prompt,
    "",
    `${HEADING} Before you finish, run each rule from the repository root and report its exit code, and show the evidence for each look (a screenshot, the output). Name any check you could not run and why.`,
    ...lines,
  ].join("\n");
}

const EDITABLE = new Set(["waiting", "needs-answer", "needs-project"]);

/** Adds or removes one check on a not-yet-started task's latest list, on the task and on its brief, so the card and the agent's prompt agree. */
function changeTaskChecks(store, taskId, change) {
  const task = store.task(taskId);
  if (!task) throw new Error("That task is gone.");
  if (!EDITABLE.has(task.state)) throw new Error("Checks can only change before the task starts.");
  const current = task.checks ?? [];
  let checks;
  if (change && typeof change.remove === "string") checks = current.filter((check) => check.text !== change.remove);
  else if (change && change.add) {
    const problem = checkProblem(change.add, current);
    if (problem) throw new Error(problem);
    checks = normalizeBriefChecks([...current, change.add]);
  } else throw new Error("Say which check to add or remove.");
  store.updateTask(taskId, () => ({ checks, rulesApproved: true }));
  for (const message of store.read().messages)
    if (message.taskId === taskId && message.kind === "brief" && message.brief)
      store.updateMessage(message.id, (current) => ({ brief: { ...current.brief, checks } }));
  return store.task(taskId);
}

module.exports = { withDoneWhen, changeTaskChecks };
