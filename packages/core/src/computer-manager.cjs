const { milagreRoots, run } = require("./computer-resources.cjs");
const { IDLE_MS, parseRows, collectConsumers } = require("./computer-consumers.cjs");

const PS = ["-axww", "-o", "pid=,ppid=,pgid=,rss=,pcpu=,stat=,args="];

/**
 * Reads what runs because of Milagre on this computer, grouped by owner (computer-consumers.cjs). It only reads:
 * stopping and pausing live in the same module's actions.
 */
function createComputerManager({
  resources,
  roots = () => new Map(),
  ports = () => ({}),
  browsers = { owned: async () => [] },
  terminals = { shells: () => new Map() },
  busy = () => new Set(),
  describe = () => null,
  activity = new Map(),
  now = Date.now,
  exec = run,
  platform = process.platform,
  self = { pid: process.pid, execPath: process.execPath },
  startedAt = now(),
} = {}) {
  async function table() {
    if (platform === "win32") return [];
    return exec("ps", PS).then(parseRows, () => []);
  }

  let inView = [];
  async function items({ focused, idleMinutes } = {}) {
    if (Array.isArray(focused)) inView = focused;
    const rows = await table();
    const found = collectConsumers({
      rows,
      roots: roots(),
      ports: ports(),
      browsers: await browsers.owned().catch(() => []),
      shells: terminals.shells(),
      busy: busy(),
      focused: new Set(inView),
      activeAt: activity,
      selfRoots: rows.length ? milagreRoots(rows, self) : [],
      now: now(),
      since: startedAt,
      idleMs: Number.isFinite(idleMinutes) && idleMinutes >= 0 ? idleMinutes * 60_000 : IDLE_MS,
    });
    return found.map((item) => (item.chatId ? { ...item, ...(describe(item.chatId) ?? { orphan: true }) } : item));
  }

  return {
    items,
    focused: () => inView,
    async read(options = {}) {
      const [snapshot, list] = await Promise.all([resources.read(options), items(options)]);
      return { ...snapshot, items: list };
    },
  };
}

module.exports = { createComputerManager };
