const fs = require("node:fs");
const path = require("node:path");

const VERSION = 2;

/**
 * The PR list's last answers on disk, so the Pull requests page paints from them after Milagre starts instead of
 * waiting on GitHub. `file` null keeps nothing. Writes wait `delay` ms and go through a temporary file.
 */
function createPullRequestListDisk({ file = null, delay = 500 } = {}) {
  let timer = null;
  let latest = null;

  /** The saved account, repositories, lists and sizes, empty when there are none or they can't be read. */
  function load() {
    let saved = null;
    try {
      if (file) saved = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {}
    if (saved?.v !== VERSION) saved = null;
    try {
      const lists = (saved?.lists ?? []).map(([key, entry]) => {
        const queries = entry.queries.map(([q, query]) => [q, { ...query, rows: new Map(query.rows.map((node) => [node.url, node])) }]);
        return [key, { ...entry, errors: [], queries: new Map(queries) }];
      });
      return { account: saved?.account ?? null, repoCache: new Map(saved?.repos ?? []), lists: new Map(lists), stats: new Map(saved?.stats ?? []) };
    } catch {
      return { account: null, repoCache: new Map(), lists: new Map(), stats: new Map() };
    }
  }

  function serialize({ account, repoCache, lists, stats }) {
    const urls = new Set();
    const saved = [...lists].map(([key, entry]) => {
      const queries = [...entry.queries].map(([q, query]) => {
        for (const url of query.rows.keys()) urls.add(url);
        return [q, { at: query.at, rows: [...query.rows.values()], sources: query.sources }];
      });
      return [key, { at: entry.at, viewer: entry.viewer, repos: entry.repos, refreshFailed: entry.refreshFailed, queries }];
    });
    for (const url of stats.keys()) if (!urls.has(url)) stats.delete(url);
    return { account, repos: [...repoCache], lists: saved, stats: [...stats] };
  }

  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!file || !latest) return;
    const value = serialize(latest);
    latest = null;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const temp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(temp, JSON.stringify({ v: VERSION, ...value }));
      fs.renameSync(temp, file);
    } catch {}
  }

  /** Saves the account, repositories, lists and sizes once the writes in the next `delay` ms have settled. */
  function save(state) {
    if (!file) return;
    latest = state;
    if (timer) return;
    timer = setTimeout(flush, delay);
    timer.unref?.();
  }

  return { load, save, flush };
}

module.exports = { createPullRequestListDisk };
