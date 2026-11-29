const clip = (text, max = 160) =>
  String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/** A pull request in words: merged and closed ones settle the task, an open one says what stands between it and merging. */
function pullRequestDetail(ref, pullRequests) {
  const pr = pullRequests.get(ref);
  const name = `PR #${pr?.number ?? /\/pull\/(\d+)/.exec(ref)?.[1] ?? "?"}`;
  if (!pr) return name;
  if (pr.state === "MERGED") return `${name} merged`;
  if (pr.state === "CLOSED") return `${name} closed without merging`;
  const notes = [
    pr.isDraft && "draft",
    pr.checks?.state === "fail" && "checks failing",
    pr.checks?.state === "running" && "checks running",
    pr.checks?.state === "pass" && "checks pass",
    pr.mergeable === "CONFLICTING" && "has merge conflicts",
    pr.reviewDecision === "CHANGES_REQUESTED" && "changes requested",
    pr.reviewDecision === "APPROVED" && "approved",
  ].filter(Boolean);
  return `${name} open${notes.length ? `, ${notes.join(", ")}` : ""}`;
}

/** What a task Chat is doing, in words the router model can answer "what needs me?" with, and where its PRs stand. */
function chatStatus(session, run, busy, pullRequests = new Map()) {
  const status = chatState(session, run, busy);
  const refs = (session?.summary?.pullRequests ?? []).filter((ref) => typeof ref === "string" && ref.includes("/pull/"));
  return status && refs.length ? `${status}; ${refs.map((ref) => pullRequestDetail(ref, pullRequests)).join("; ")}` : status;
}

function chatState(session, run, busy) {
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
  const local = (task, pullRequests) => (task.projectPath && task.sessionId !== null ? (ports.taskStatus?.(task, pullRequests) ?? null) : null);
  /** The owner's pull requests by URL, from the Pull requests page's cached list; none when GitHub doesn't answer in time. */
  async function pullRequestsByUrl() {
    const items = ports.pullRequests ? await ports.withTimeout(ports.pullRequests(), 4000).catch(() => []) : [];
    return new Map((items ?? []).map((item) => [item.url, item]));
  }
  async function forTasks(tasks) {
    const statuses = new Map();
    const pullRequests = await pullRequestsByUrl();
    const away = new Map();
    for (const task of tasks) {
      if (task.remoteTaskId && task.remoteComputerId) away.set(task.remoteComputerId, [...(away.get(task.remoteComputerId) ?? []), task]);
      else statuses.set(task.id, local(task, pullRequests));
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

module.exports = { chatStatus, createTaskStatuses, pullRequestDetail };
