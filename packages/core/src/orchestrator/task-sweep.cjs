const { taskSwept } = require("@milagre/shared/orchestrator");
const { mirrorTask } = require("./placement.cjs");

const REMOTE_READ_MS = 4000;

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
          (task.sessionId !== remote.sessionId ||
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
