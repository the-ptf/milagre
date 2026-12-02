const { idleItems } = require("./computer-consumers.cjs");

const GRACE_MS = 5000;
const POLL_MS = 100;
/** A command line whose words survive being typed again: no quotes, no characters a shell would act on. */
const SAFE_COMMAND = /^[\w@%+=:,./-]+( [\w@%+=:,./-]+)*$/;
const PAUSABLE = new Set(["terminal", "server"]);

const alive = (kill, pid) => {
  try {
    kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
};

/**
 * Stops and pauses what computer-consumers.cjs lists, and nothing else: a pid is only ever signalled while it is part of
 * a listed item, which is only ever built from processes Milagre started. A Chat's agent is closed through its session
 * (it resumes on the next message); everything else gets SIGTERM, then SIGKILL after the grace period. The agent of a Chat
 * with a turn running is never stopped, however it was asked for; its Terminals, browsers and servers can be, when the
 * person asks for them by id (the idle list never holds them).
 */
function createComputerActions({
  items,
  isBusy = () => false,
  closeAgent,
  memoryPercent = async () => null,
  kill = (pid, signal) => process.kill(pid, signal),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now = Date.now,
  graceMs = GRACE_MS,
  progress = () => {},
  cwdOf = async () => null,
  startServer = async () => {},
}) {
  const stopped = new Map();
  const signal = (pids, name) => {
    for (const pid of pids) {
      try {
        kill(pid, name);
      } catch {}
    }
  };

  async function terminate(item) {
    if (item.kind === "agent") {
      await closeAgent(item.chatId);
      return "ok";
    }
    // An interactive shell ignores SIGTERM but exits on SIGHUP, so a Terminal is asked the way a closing window would.
    signal(item.pids, item.kind === "terminal" ? "SIGHUP" : "SIGTERM");
    const deadline = now() + graceMs;
    while (item.pids.some((pid) => alive(kill, pid)) && now() < deadline) await sleep(POLL_MS);
    const left = item.pids.filter((pid) => alive(kill, pid));
    if (!left.length) return "ok";
    progress({ id: item.id, state: "forcing" });
    signal(left, "SIGKILL");
    return "forced";
  }

  const remember = () => {
    for (const key of [...stopped.keys()].slice(0, Math.max(0, stopped.size - 20))) stopped.delete(key);
  };

  async function free({ ids, focused, idleMinutes, client } = {}) {
    const list = await items({ focused, idleMinutes, client });
    const wanted = Array.isArray(ids) ? ids : null;
    const targets = wanted ? list.filter((item) => wanted.includes(item.id)) : idleItems(list);
    const before = await memoryPercent();
    const results = [];
    for (const item of targets) {
      const summary = {
        id: item.id,
        kind: item.kind,
        chatId: item.chatId,
        title: item.title,
        port: item.port,
        command: item.command,
        pid: item.pid,
        bytes: item.bytes,
      };
      if (!item.stoppable) results.push({ ...summary, state: "refused" });
      else if (item.kind === "agent" && (item.running || isBusy(item.chatId))) results.push({ ...summary, state: "busy" });
      else {
        progress({ id: item.id, state: "quitting" });
        const cwd = item.kind === "server" ? await cwdOf(item.pid).catch(() => null) : null;
        try {
          const state = await terminate(item);
          if (item.kind === "server" && SAFE_COMMAND.test(item.command ?? "")) stopped.set(item.id, { chatId: item.chatId, command: item.command, cwd });
          results.push({ ...summary, state, ...(stopped.has(item.id) ? { restartable: true } : {}) });
        } catch (error) {
          results.push({ ...summary, state: "failed", error: error.message });
        }
      }
      progress({ id: item.id, state: results.at(-1).state });
    }
    remember();
    const done = results.filter((result) => result.state === "ok" || result.state === "forced");
    return { results, freed: done.reduce((sum, result) => sum + result.bytes, 0), before, after: await memoryPercent() };
  }

  async function pause({ id, paused }) {
    const item = (await items()).find((candidate) => candidate.id === id);
    if (!item || !PAUSABLE.has(item.kind)) throw new Error("That can't be paused.");
    signal(item.pids, paused ? "SIGSTOP" : "SIGCONT");
    return { id, paused: Boolean(paused) };
  }

  /** Starts a server this host stopped, again, in a new Terminal of its Chat. Only ids from `free` work: no command comes from the caller. */
  async function restart({ id }) {
    const server = stopped.get(id);
    if (!server) throw new Error("That server wasn't stopped from here, or it has been forgotten.");
    await startServer(server);
    stopped.delete(id);
    return { id };
  }

  return { free, pause, restart };
}

module.exports = { createComputerActions, GRACE_MS };
