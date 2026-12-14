const { placedColumn, taskBlockedText, taskSwept } = require("@milagre/shared/orchestrator");
const { openSubchatsBelow } = require("@milagre/shared/done");
const { chatActivity } = require("@milagre/shared/chat-activity");
const { mirrorTask } = require("./placement.cjs");

const REMOTE_READ_MS = 4000;
const PR_READ_MS = 8000;
const PR_BATCH = 60;

function createTaskSweep({ store, ports, now = () => Date.now() }) {
  function localGone(retentionHours) {
    const busy = ports.busy();
    const gone = [];
    for (const task of store.read().tasks) {
      if (task.remoteTaskId || task.state !== "started" || task.sessionId === null || !task.projectPath) continue;
      const state = ports.heldState(task.projectPath);
      if (!state) continue;
      const session = state.sessions?.[task.sessionId];
      if (!taskSwept(session, { busy: busy.has(ports.chatKey(task.projectPath, task.sessionId)), retentionHours, now: now(), outcome: task.outcome })) continue;
      const hiddenIdle = session && !session.archived && !session.done_at && session.orchestrator?.hidden !== false;
      gone.push({ task, archive: hiddenIdle });
    }
    return gone;
  }

  const settled = (projectPath, session, busy) =>
    !busy.has(ports.chatKey(projectPath, session.id)) &&
    !session.queued?.length &&
    !taskBlockedText(session) &&
    chatActivity(session, undefined).activity === "idle";

  /** The task's Chat when it, and every open Subchat that Done would take along, sits idle after a completed turn. */
  function idleOpen(task, busy) {
    if (task.remoteTaskId || task.state !== "started" || task.sessionId === null || !task.projectPath) return null;
    const sessions = ports.heldState(task.projectPath)?.sessions;
    const session = sessions?.[task.sessionId];
    if (!session || session.archived || session.done_at || placedColumn(session) || session.summary?.lastOutcome !== "completed") return null;
    if (!settled(task.projectPath, { id: task.sessionId, ...session }, busy)) return null;
    const below = openSubchatsBelow(sessions, task.sessionId);
    return below.every((subchat) => settled(task.projectPath, subchat, busy) && subchat.summary?.lastOutcome === "completed") ? session : null;
  }

  async function readPullRequests(urls) {
    const unique = [...new Set(urls)];
    const read = [];
    for (let at = 0; at < unique.length; at += PR_BATCH) {
      const batch = await ports.withTimeout(Promise.resolve(ports.pullRequests(unique.slice(at, at + PR_BATCH))), PR_READ_MS).catch(() => null);
      read.push(...(batch ?? []));
    }
    return new Map(read.map((pr) => [pr.url, pr]));
  }

  /**
   * Moves to Done each idle task Chat whose pull requests are merged (none open) and whose Worktree holds nothing the
   * merges didn't take in, dated when the last one merged: the Done sweep then archives it and removes its Worktree
   * once the Done retention passes. A Chat the owner reopens stays open until another of its PRs merges.
   */
  async function doneOnMerge() {
    const busy = ports.busy();
    const candidates = [];
    for (const task of store.read().tasks) {
      const urls = idleOpen(task, busy) && ports.pullRequestUrls(ports.heldState(task.projectPath).sessions[task.sessionId]);
      if (urls?.length) candidates.push({ task, urls });
    }
    if (!candidates.length) return [];
    const prs = await readPullRequests(candidates.flatMap(({ urls }) => urls));
    const marked = [];
    for (const { task, urls } of candidates) {
      if (urls.some((url) => !prs.has(url) || prs.get(url).state === "OPEN")) continue;
      const merged = urls.map((url) => prs.get(url)).filter((pr) => pr.state === "MERGED");
      if (!merged.length || merged.every((pr) => task.mergedDone?.includes(pr.url))) continue;
      const heads = merged.map((pr) => pr.headRefOid).filter(Boolean);
      if (!(await Promise.resolve(ports.workMerged(task.projectPath, task.sessionId, heads)).catch(() => false))) continue;
      const fresh = store.task(task.id);
      if (!fresh || fresh.projectPath !== task.projectPath || fresh.sessionId !== task.sessionId) continue;
      const session = idleOpen(fresh, ports.busy());
      const latest = session ? ports.pullRequestUrls(session) : [];
      if (!session || latest.length !== urls.length || latest.some((url) => !urls.includes(url))) continue;
      const mergedAt = Math.max(...merged.map((pr) => Date.parse(pr.mergedAt ?? "")).filter(Number.isFinite));
      const acknowledge = (mergedDone) =>
        store.update((current) => ({ ...current, tasks: current.tasks.map((entry) => (entry.id === task.id ? { ...entry, mergedDone } : entry)) }));
      acknowledge([...new Set([...(task.mergedDone ?? []), ...merged.map((pr) => pr.url)])]);
      try {
        await ports.markDone(task.projectPath, task.sessionId, Math.min(now(), Number.isFinite(mergedAt) ? mergedAt : now()));
      } catch (error) {
        if (!ports.heldState(task.projectPath)?.sessions?.[task.sessionId]?.done_at) acknowledge(task.mergedDone ?? []);
        console.warn("[orchestrator] couldn't move a merged task's Chat to Done:", error.message);
        continue;
      }
      marked.push(task.id);
    }
    return marked;
  }

  // async so a port that throws before it's wired (the daemon's first sweep runs mid-startup) reads as offline, not a failed sweep
  const readRemote = async (computerId) => ports.remote.invoke(computerId, "orchestrator:read", []);

  async function remoteGone() {
    const mirrors = store.read().tasks.filter((task) => task.remoteTaskId && task.remoteComputerId);
    if (!mirrors.length || !ports.remote?.enabled?.()) return [];
    const gone = [];
    for (const computerId of new Set(mirrors.map((task) => task.remoteComputerId))) {
      const snapshot = await ports.withTimeout(readRemote(computerId), REMOTE_READ_MS).catch(() => null);
      if (!Array.isArray(snapshot?.tasks)) continue;
      const kept = new Map(snapshot.tasks.map((task) => [task.id, task]));
      for (const mirror of mirrors) {
        if (mirror.remoteComputerId !== computerId) continue;
        const task = store.read().tasks.find((entry) => entry.id === mirror.id);
        if (task?.remoteComputerId !== computerId || task.remoteTaskId !== mirror.remoteTaskId) continue;
        const remote = kept.get(task.remoteTaskId);
        if (!remote) {
          if (!(task.sourceChatId && !task.sessionId && task.remoteTaskId === task.id)) gone.push({ task, archive: false });
        } else if (
          (task.state !== "routing" || (task.sourceChatId && task.remoteTaskId === task.id)) &&
          remote.state &&
          remote.state !== "routing" &&
          (task.state !== remote.state ||
            task.sessionId !== remote.sessionId ||
            task.error !== remote.error ||
            task.limit?.provider !== remote.limit?.provider ||
            task.limit?.resetsAt !== remote.limit?.resetsAt)
        )
          mirrorTask(store, task, remote, task.reason.computer);
      }
    }
    return gone;
  }

  async function sweep() {
    if (ports.pullRequests) await doneOnMerge().catch((error) => console.warn("[orchestrator] the merged-task check failed:", error.message));
    const { retentionHours } = ports.doneSettings();
    const remote = await remoteGone();
    const gone = [...localGone(retentionHours), ...remote];
    if (!gone.length) return [];
    const kept = new Set();
    for (const { task } of gone) {
      if (task.remoteTaskId) continue;
      // An earlier archive or remote read can take a while: confirm the task is still Done right before acting.
      const fresh = localGone(retentionHours).find((entry) => entry.task.id === task.id);
      if (!fresh) {
        kept.add(task.id);
        continue;
      }
      if (fresh.archive)
        await ports
          .archive(task.projectPath, task.sessionId)
          .catch((error) => console.warn("[orchestrator] couldn't archive a Done task's Chat:", error.message));
    }
    const ids = new Set(gone.map(({ task }) => task.id).filter((id) => !kept.has(id)));
    store.update((current) => ({ ...current, tasks: current.tasks.filter((task) => !ids.has(task.id)) }));
    for (const id of ids) ports.images.drop(id);
    return [...ids];
  }

  let timer = null;
  let running = null;
  const run = () =>
    (running ??= sweep()
      .catch((error) => {
        console.warn("[orchestrator] the Done task sweep failed:", error.message);
        return [];
      })
      .finally(() => (running = null)));
  return {
    sweep: run,
    start(intervalMs) {
      timer ??= setInterval(() => void run(), intervalMs);
      timer.unref?.();
      void run();
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
  };
}

module.exports = { createTaskSweep };
