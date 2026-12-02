const { milagreRoots, run } = require("./computer-resources.cjs");
const { IDLE_MS, parseRows, collectConsumers, otherApps } = require("./computer-consumers.cjs");

const TABLE_TTL_MS = 2000;
const GROW_BYTES = 400 * 1024 ** 2;
const GROW_WINDOW_MS = 10 * 60_000;
const GROW_MIN_AGE_MS = 60_000;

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
  idleMinutes: savedIdleMinutes = () => IDLE_MS / 60_000,
  activity = new Map(),
  now = Date.now,
  exec = run,
  platform = process.platform,
  self = { pid: process.pid, execPath: process.execPath },
  startedAt = now(),
} = {}) {
  let cached = { at: -Infinity, rows: null };
  /** One `ps` serves every reader in a couple of seconds: the toolbar, a page, the host loop and the phone all ask. */
  function table() {
    if (platform === "win32") return Promise.resolve([]);
    if (!cached.rows || now() - cached.at >= TABLE_TTL_MS) cached = { at: now(), rows: exec("ps", PS).then(parseRows, () => []) };
    return cached.rows;
  }

  const views = new Map();
  const history = new Map();
  const FOCUS_TTL_MS = 30_000;
  const inView = () => {
    for (const [client, view] of views) {
      if (now() - view.at < FOCUS_TTL_MS) continue;
      for (const chatId of view.chats) activity.set(chatId, now());
      views.delete(client);
    }
    return [...new Set([...views.values()].flatMap((view) => view.chats))];
  };

  /** What each client says it is looking at; one client's list never replaces another's, and a Chat that leaves view starts its idle clock then. */
  function setFocus(client, chats) {
    const before = views.get(client)?.chats ?? [];
    for (const chatId of before) if (!chats.includes(chatId)) activity.set(chatId, now());
    views.set(client, { chats, at: now() });
  }

  /** Memory that grew 400 MB or more over the last 10 minutes, once there are samples a minute apart. */
  function growth(item, at) {
    const samples = (history.get(item.id) ?? []).filter((sample) => at - sample.at <= GROW_WINDOW_MS);
    samples.push({ at, bytes: item.bytes });
    history.set(item.id, samples);
    const first = samples[0];
    return at - first.at >= GROW_MIN_AGE_MS && item.bytes - first.bytes >= GROW_BYTES ? { bytes: item.bytes - first.bytes, ms: at - first.at } : null;
  }

  async function scan({ focused, idleMinutes = savedIdleMinutes(), client = "local" } = {}) {
    if (Array.isArray(focused)) setFocus(client, focused);
    const rows = await table();
    const at = now();
    const found = collectConsumers({
      rows,
      roots: roots(),
      ports: ports(),
      browsers: await browsers.owned().catch(() => []),
      shells: terminals.shells(),
      busy: busy(),
      focused: new Set(inView()),
      activeAt: activity,
      selfRoots: rows.length ? milagreRoots(rows, self) : [],
      now: at,
      since: startedAt,
      idleMs: Number.isFinite(idleMinutes) && idleMinutes >= 0 ? idleMinutes * 60_000 : IDLE_MS,
    });
    for (const id of history.keys()) if (!found.some((item) => item.id === id)) history.delete(id);
    const items = found.map((item) => {
      const grow = item.kind === "app" ? null : growth(item, at);
      return { ...item, ...(item.chatId ? (describe(item.chatId) ?? { orphan: true }) : {}), ...(grow ? { grow } : {}) };
    });
    return { items, ...(rows.length ? otherApps(rows, found) : { others: [], rest: 0 }) };
  }

  return {
    items: async (options) => (await scan(options)).items,
    focused: inView,
    focus: setFocus,
    async read(options = {}) {
      const [snapshot, { items, others, rest }] = await Promise.all([resources.read(options), scan(options)]);
      return { ...snapshot, items, others, othersRest: rest };
    },
  };
}

module.exports = { createComputerManager };
