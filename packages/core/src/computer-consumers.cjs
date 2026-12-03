const IDLE_MS = 30 * 60_000;

/** A command line whose words survive being typed again: no quotes, no characters a shell would act on. */
const SAFE_COMMAND = /^[\w@%+=:,./-]+( [\w@%+=:,./-]+)*$/;

function parseRows(text) {
  const rows = [];
  for (const line of text.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+([\d.]+)\s+(\S+)\s+(.*)$/.exec(line);
    if (match)
      rows.push({
        pid: Number(match[1]),
        ppid: Number(match[2]),
        pgid: Number(match[3]),
        rss: Number(match[4]) * 1024,
        cpu: Number(match[5]),
        paused: match[6].startsWith("T"),
        args: match[7].trim(),
      });
  }
  return rows;
}

function childrenOf(rows) {
  const children = new Map();
  for (const row of rows) {
    if (!children.has(row.ppid)) children.set(row.ppid, []);
    children.get(row.ppid).push(row.pid);
  }
  return children;
}

function subtree(roots, children, claimed) {
  const pids = [];
  const stack = [...roots];
  const seen = new Set();
  while (stack.length) {
    const pid = stack.pop();
    if (seen.has(pid) || claimed.has(pid)) continue;
    seen.add(pid);
    pids.push(pid);
    stack.push(...(children.get(pid) ?? []));
  }
  return pids;
}

const repeated = (values) => new Set(values.filter((value, index) => value && values.indexOf(value) !== index));

/**
 * What runs because of Milagre, grouped by owner: a Chat's agent, its browsers, its Terminal shells and the servers
 * listening on its ports, plus Milagre's own processes. Each process belongs to one item: servers first, then browsers,
 * Terminals, then what is left of the agent's tree.
 *
 * Idle means the Chat has no turn running, isn't being looked at and made no sound for `idleMs`. A Chat never seen since
 * the host started counts from `since`, so a restart never makes everything idle at once.
 */
function collectConsumers({
  rows,
  roots = new Map(),
  ports = {},
  browsers = [],
  shells = new Map(),
  busy = new Set(),
  focused = new Set(),
  activeAt = new Map(),
  selfRoots = [],
  now,
  since = now,
  idleMs = IDLE_MS,
}) {
  const byPid = new Map(rows.map((row) => [row.pid, row]));
  const children = childrenOf(rows);
  const claimed = new Set();
  const sharedRoots = repeated([...roots.values()].map((root) => root.pid));
  const sharedPorts = repeated(Object.values(ports).flatMap((list) => list.map((port) => port.pid)));
  const items = [];
  const add = (item, pids) => {
    const live = pids.filter((pid) => byPid.has(pid));
    if (!live.length) return;
    for (const pid of live) claimed.add(pid);
    const chatId = item.chatId ?? null;
    const lastActiveAt = activeAt.get(chatId) ?? since;
    const running = chatId !== null && busy.has(chatId);
    const paused = live.every((pid) => byPid.get(pid).paused);
    const idleFor = Math.max(0, now - lastActiveAt);
    items.push({
      ...item,
      pids: live,
      pid: live[0],
      bytes: live.reduce((sum, pid) => sum + byPid.get(pid).rss, 0),
      cpu: live.reduce((sum, pid) => sum + byPid.get(pid).cpu, 0),
      running,
      paused,
      idleFor,
      idle: item.stoppable !== false && !running && !paused && !(chatId !== null && focused.has(chatId)) && idleFor >= idleMs,
    });
  };

  const ownGroups = new Set(
    [...roots.values(), ...[...shells.values()].map((pids) => ({ pid: pids[0], agents: pids.slice(1) }))].flatMap((root) =>
      [root.pid, ...(root.agents ?? [])].map((pid) => byPid.get(pid)?.pgid),
    ),
  );
  for (const [chatId, list] of Object.entries(ports)) {
    for (const port of list) {
      const row = byPid.get(port.pid);
      if (!row || sharedPorts.has(port.pid)) continue;
      const group = ownGroups.has(row.pgid) ? [] : rows.filter((other) => other.pgid === row.pgid && !claimed.has(other.pid)).map((other) => other.pid);
      add(
        {
          id: `server:${chatId}:${port.pid}`,
          kind: "server",
          chatId,
          title: `:${port.port}`,
          detail: port.command,
          command: byPid.get(port.pid).args,
          restartable: SAFE_COMMAND.test(byPid.get(port.pid).args),
          port: port.port,
          stoppable: true,
        },
        subtree([port.pid, ...group], children, claimed),
      );
    }
  }
  for (const browser of browsers)
    add(
      { id: `browser:${browser.chatId}:${browser.pid}`, kind: "browser", chatId: browser.chatId, title: "Browser", stoppable: true },
      subtree([browser.pid], children, claimed),
    );
  for (const [chatId, pids] of shells)
    for (const pid of pids)
      add({ id: `terminal:${chatId}:${pid}`, kind: "terminal", chatId, title: "Terminal", stoppable: true }, subtree([pid], children, claimed));
  for (const [chatId, root] of roots)
    add(
      { id: `agent:${chatId}`, kind: "agent", chatId, title: "Agent", stoppable: true },
      subtree([sharedRoots.has(root.pid) ? null : root.pid, ...(root.agents ?? [])].filter(Boolean), children, claimed),
    );
  add({ id: "app", kind: "app", chatId: null, title: "Milagre", stoppable: false }, subtree(selfRoots, children, claimed));
  return items.sort((a, b) => b.bytes - a.bytes);
}

const APP_NAME = /([^/]+)\.app\//;
const nameOf = (args) => APP_NAME.exec(args)?.[1] ?? args.split(/\s/, 1)[0].split("/").pop();

/** Everything else, by app, largest first: what no item above owns. Read only; Milagre never stops these. */
function otherApps(rows, items, { top = 6 } = {}) {
  const claimed = new Set(items.flatMap((item) => item.pids));
  const byName = new Map();
  for (const row of rows) if (!claimed.has(row.pid) && row.rss > 0) byName.set(nameOf(row.args), (byName.get(nameOf(row.args)) ?? 0) + row.rss);
  const sorted = [...byName].map(([name, bytes]) => ({ name, bytes })).sort((a, b) => b.bytes - a.bytes);
  return { others: sorted.slice(0, top), rest: sorted.slice(top).reduce((sum, app) => sum + app.bytes, 0) };
}

const STOP_ORDER = ["browser", "server", "terminal", "agent"];

/** Idle items, cheapest to lose first: browsers, dev servers, Terminals, agents. */
function idleItems(items) {
  return items.filter((item) => item.idle).sort((a, b) => STOP_ORDER.indexOf(a.kind) - STOP_ORDER.indexOf(b.kind) || b.bytes - a.bytes);
}

module.exports = { IDLE_MS, parseRows, collectConsumers, idleItems, otherApps };
