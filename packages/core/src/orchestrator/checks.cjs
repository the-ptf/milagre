const { normalizeBriefChecks } = require("@milagre/shared/orchestrator");

const HEADING = "Done when every check below holds.";

/** The task prompt with its done conditions as the last section, replacing any earlier one so a restart never repeats it. */
function withDoneWhen(prompt, checks) {
  const cut = prompt.indexOf(`\n\n${HEADING}`);
  const base = cut === -1 ? prompt : prompt.slice(0, cut);
  if (!checks.length) return base;
  const lines = checks.map((check) =>
    check.kind === "rule"
      ? `- Rule: \`${check.text}\`${check.expect ? ` (${check.expect})` : ""}`
      : `- Look: ${check.text}${check.expect ? ` (${check.expect})` : ""}`,
  );
  return [
    base,
    "",
    `${HEADING} Before you finish, run each rule from the repository root and report its exit code, and show the evidence for each look (a screenshot, the output). Name any check you could not run and why.`,
    ...lines,
  ].join("\n");
}

const EDITABLE = new Set(["waiting", "needs-answer", "needs-project"]);

/** Replaces a not-yet-started task's checks on the task and on its brief, so the card and the agent's prompt agree. */
function setTaskChecks(store, taskId, raw) {
  const task = store.task(taskId);
  if (!task) throw new Error("That task is gone.");
  if (!EDITABLE.has(task.state)) throw new Error("Checks can only change before the task starts.");
  const checks = normalizeBriefChecks(raw);
  store.updateTask(taskId, () => ({ checks }));
  for (const message of store.read().messages)
    if (message.taskId === taskId && message.kind === "brief" && message.brief)
      store.updateMessage(message.id, (current) => ({ brief: { ...current.brief, checks } }));
  return store.task(taskId);
}

module.exports = { withDoneWhen, setTaskChecks };
