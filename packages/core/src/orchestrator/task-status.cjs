const clip = (text, max = 160) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/** What a task Chat is doing, in words the router model can answer "what needs me?" with. */
function chatStatus(session, run, busy) {
  if (!session) return null;
  if (session.archived) return "archived";
  const answered = run?.answered ?? {};
  const approval = run?.approvals?.find((request) => !(request.requestId in answered));
  if (approval) return `needs you: waiting on your approval for ${clip(approval.title || approval.tool)}`;
  const question = run?.questions?.find((request) => !(request.requestId in answered));
  if (question) return `needs you: asking ${clip(question.questions?.[0]?.question ?? "a question")}`;
  const blocked = session.orchestrator?.blocked?.reason;
  if (blocked) return `needs you: blocked, ${clip(blocked)}`;
  if (run || busy) return "working";
  if (session.done_at) return "done";
  return "finished its turn, waiting for you to review it or reply";
}

/** Each task's status for the router: this computer's from its Chats, another computer's by asking it (3 s at most). */
function createTaskStatuses({ store, ports }) {
  const local = (task) => (task.projectPath && task.sessionId !== null ? (ports.taskStatus?.(task) ?? null) : null);
  async function forTasks(tasks) {
    const statuses = new Map();
    const away = new Map();
    for (const task of tasks) {
      if (task.remoteTaskId && task.remoteComputerId) away.set(task.remoteComputerId, [...(away.get(task.remoteComputerId) ?? []), task]);
      else statuses.set(task.id, local(task));
    }
    await Promise.all(
      [...away].map(async ([computerId, list]) => {
        const seen = ports.remote ? await ports.withTimeout(ports.remote.invoke(computerId, "orchestrator:statuses", []), 3000).catch(() => null) : null;
        for (const task of list) statuses.set(task.id, seen?.[task.remoteTaskId] ?? `runs on ${task.computer ?? "another computer"}, status unknown`);
      }),
    );
    return statuses;
  }
  return {
    forTasks,
    here: () => Object.fromEntries(store.read().tasks.flatMap((task) => (task.remoteTaskId ? [] : [[task.id, local(task)]]))),
  };
}

module.exports = { chatStatus, createTaskStatuses };
