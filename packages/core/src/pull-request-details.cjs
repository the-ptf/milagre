const fs = require("node:fs");
const { background } = require("./process-lanes.cjs");

const HELD = 60;
const HELD_SIZE = 300_000;
const WARM = 20;
const READS = new Set(["detail", "image", "diffFiles", "diffFile", "labels", "reviewerCandidates"]);

const VERSION = 2;

function load(file) {
  if (!file) return new Map();
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    if (saved?.v !== VERSION || !Array.isArray(saved.held)) return new Map();
    return new Map(saved.held.filter(([key, entry]) => typeof key === "string" && entry?.pr && typeof entry.at === "number"));
  } catch {
    return new Map();
  }
}

/**
 * Keeps the last read of each PR, by GitHub account, repository and number, so opening it again answers at once with
 * `held: true` while a fresh read runs behind it (`fresh: true` waits for that read). Two reads of one PR share one
 * GitHub read; a write or a failed read drops the PR's copy (every PR of the repository for a write that names none), and a change of account (`account()`, null when signed
 * out) drops every other account's. `warm` reads ahead the open PRs a list shows as the viewer's.
 */
function holdDetails(methods, { file = null, repoOf = async () => null, account = async () => null, now = Date.now, delay = 1000 } = {}) {
  const held = load(file);
  const reading = new Map();
  let timer = null;
  let signedIn;

  function flush() {
    clearTimeout(timer);
    timer = null;
    if (!file) return;
    const temp = `${file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify({ v: VERSION, held: [...held] }));
      fs.renameSync(temp, file);
    } catch {}
  }
  function save() {
    if (!file || timer) return;
    timer = setTimeout(flush, delay);
    timer.unref?.();
  }

  function forgetOthers(current) {
    if (current === signedIn) return;
    signedIn = current;
    for (const key of held.keys()) if (!current || !key.startsWith(`${current}\0`)) held.delete(key);
    reading.clear();
    save();
  }

  async function repoKey(cwd) {
    const [current, repo] = await Promise.all([account().catch(() => null), repoOf(cwd).catch(() => null)]);
    forgetOthers(current);
    return `${current}\0${repo ?? cwd}\0`;
  }
  const keyOf = async (cwd, number) => `${await repoKey(cwd)}${Number(number)}`;

  function read(key, request) {
    const running = reading.get(key);
    if (running) return running;
    const work = methods.detail(request).then((result) => {
      if (reading.get(key) !== work) return result;
      held.delete(key);
      if (result?.ok && signedIn && JSON.stringify(result.pr).length <= HELD_SIZE) held.set(key, { at: now(), pr: result.pr });
      for (const old of [...held.keys()].slice(0, Math.max(0, held.size - HELD))) held.delete(old);
      save();
      return result;
    });
    const forget = () => reading.get(key) === work && reading.delete(key);
    work.then(forget, forget);
    reading.set(key, work);
    return work;
  }

  const shared = { ...methods };
  shared.detail = async (request = {}) => {
    const key = await keyOf(request.cwd, request.number);
    const signed = signedIn ?? null;
    const hit = request.fresh ? null : held.get(key);
    if (hit) void read(key, request).catch(() => {});
    const result = hit ? { ok: true, pr: hit.pr, held: true } : await read(key, request);
    return result?.ok ? { ...result, account: signed } : result;
  };
  for (const [name, method] of Object.entries(methods)) {
    if (READS.has(name)) continue;
    shared[name] = async (request = {}) => {
      try {
        return await method(request);
      } finally {
        const repo = await repoKey(request.cwd);
        const number = Number(request.number);
        const one = request.number != null && Number.isSafeInteger(number) && number > 0;
        for (const kept of [held, reading]) for (const key of kept.keys()) if (one ? key === `${repo}${number}` : key.startsWith(repo)) kept.delete(key);
        save();
      }
    };
  }

  /** Reads ahead, one at a time in the background lane, the newest open PRs the viewer wrote or was asked to review. */
  shared.warm = (items) => {
    const wanted = (Array.isArray(items) ? items : [])
      .filter((item) => item?.state === "OPEN" && (item.authored || item.reviewRequested) && item.projects?.[0]?.cwd)
      .toSorted((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
      .slice(0, WARM);
    return background(async () => {
      for (const item of wanted) {
        const request = { cwd: item.projects[0].cwd, number: item.number };
        const key = await keyOf(request.cwd, request.number);
        if (held.get(key)?.pr?.updatedAt === item.updatedAt) continue;
        await read(key, request).catch(() => {});
      }
    });
  };
  shared.close = flush;
  return shared;
}

module.exports = { holdDetails };
