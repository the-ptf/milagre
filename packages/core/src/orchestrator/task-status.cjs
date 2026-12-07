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
  const refs = (session?.summary?.pullRequests ?? []).filter((ref) => typeof ref === "string" && ref.includes("/pull/"));
  const merged = refs.length > 0 && refs.every((ref) => pullRequests.get(ref)?.state === "MERGED");
  const status = chatState(session, run, busy, merged);
  return status && refs.length ? `${status}; ${refs.map((ref) => pullRequestDetail(ref, pullRequests)).join("; ")}` : status;
}

function chatState(session, run, busy, merged = false) {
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
  if (session.done_at || merged) return "done";
  return "finished its turn, waiting for you to review it or reply";
}

/** Each task's status for the router: this computer's from its Chats, another computer's by asking it (3 s at most). */
function createTaskStatuses({ store, ports }) {
  const local = (task, pullRequests) => (task.projectPath && task.sessionId !== null ? (ports.taskStatus?.(task, pullRequests) ?? null) : null);
  /** The tasks' pull requests by URL, read from GitHub (cached a minute); none when it doesn't answer in time. */
  async function pullRequestsByUrl(tasks) {
    const urls = tasks.flatMap((task) => ports.taskPullRequests?.(task) ?? []);
    const items = ports.pullRequests && urls.length ? await ports.withTimeout(ports.pullRequests(urls), 6000).catch(() => []) : [];
    return new Map((items ?? []).map((item) => [item.url, item]));
  }
  async function awayStatuses(computerId) {
    const online = ports.remote?.list?.().find((computer) => computer.id === computerId)?.online !== false;
    if (!ports.remote || !online) return null;
    return ports.withTimeout(ports.remote.invoke(computerId, "orchestrator:statuses", []), 3000).catch(() => null);
  }
  async function forTasks(tasks) {
    const statuses = new Map();
    const away = new Map();
    for (const task of tasks)
      if (task.remoteTaskId && task.remoteComputerId) away.set(task.remoteComputerId, [...(away.get(task.remoteComputerId) ?? []), task]);
    const [pullRequests] = await Promise.all([
      pullRequestsByUrl(tasks.filter((task) => !task.remoteTaskId)),
      ...[...away].map(async ([computerId, list]) => {
        const seen = await awayStatuses(computerId);
        for (const task of list) statuses.set(task.id, seen?.[task.remoteTaskId] ?? `runs on ${task.computer ?? "another computer"}, status unknown`);
      }),
    ]);
    for (const task of tasks) if (!(task.remoteTaskId && task.remoteComputerId)) statuses.set(task.id, local(task, pullRequests));
    return statuses;
  }
  return {
    forTasks,
    /** This computer's own tasks for another computer's router, with where their PRs stand. */
    async here() {
      const mine = store.read().tasks.filter((task) => !task.remoteTaskId);
      const pullRequests = await pullRequestsByUrl(mine);
      return Object.fromEntries(mine.map((task) => [task.id, local(task, pullRequests)]));
    },
  };
}

module.exports = { chatStatus, createTaskStatuses, pullRequestDetail };
