const fs = require("node:fs/promises");
const path = require("node:path");
const { run } = require("./computer-resources.cjs");
const { createProjectRules } = require("./computer-disk-projects.cjs");

const DAY = 86_400_000;
const INSTALLER_AGE_DAYS = 90;
const INSTALLER = /\.(dmg|pkg)$/i;

/** Folders Milagre never empties, moves or deletes, however they are asked for; relative to the home folder. */
const PROTECTED = [
  "Library/Application Support",
  "Library/Keychains",
  "Library/Mail",
  "Library/Messages",
  "Library/Developer/Xcode/Archives",
  "Library/Containers/com.docker.docker",
  ".docker",
  ".ssh",
  ".gnupg",
];

const SAFE_RULES = [
  { id: "xcode", title: "Xcode DerivedData", platforms: ["darwin"], paths: ["Library/Developer/Xcode/DerivedData"] },
  {
    id: "packages",
    title: "Package caches",
    detail: "npm, pnpm, bun, Homebrew",
    paths: [".npm/_cacache", ".bun/install/cache", "Library/Caches/pnpm", "Library/Caches/Homebrew", ".cache/pnpm", ".cache/yarn"],
  },
  { id: "logs", title: "App logs and crash reports", platforms: ["darwin"], paths: ["Library/Logs"] },
];

const inside = (parent, child) => child !== parent && child.startsWith(parent + path.sep);
const within = (parent, child) => child === parent || inside(parent, child);
const short = (home, file) => (within(home, file) ? `~${file.slice(home.length)}` : file);

function parseDu(text) {
  const match = /^(\d+)\s/.exec(text.trim());
  return match ? Number(match[1]) * 1024 : 0;
}

/**
 * Milagre Clean: what can leave the disk, from rules alone (paths, git status, modification times; no model). "Comes back
 * on its own" (caches and logs) is deleted; "Review first" (old installers, build folders of projects nobody touched)
 * goes to the Trash and can be put back. Every path is checked against the protected list right before it is touched,
 * and a request only ever names ids from the last check: no path comes from a caller.
 */
function createComputerDisk({
  homeDir,
  platform = process.platform,
  projects = async () => [],
  protectedPaths = () => [],
  exec = run,
  git = (cwd, args) =>
    require("./git/client.cjs")
      .createGit()
      .read.run(cwd, args)
      .then(
        (result) => (result.ok ? result.stdout : null),
        () => null,
      ),
  now = Date.now,
  historyFile = null,
  trashDir = platform === "darwin" ? path.join(homeDir, ".Trash") : platform === "linux" ? path.join(homeDir, ".local/share/Trash/files") : null,
  files = fs,
}) {
  let checked = { items: [], at: null };
  const undoable = new Map();
  const exists = (file) =>
    files.stat(file).then(
      () => true,
      () => false,
    );
  const isDirectory = (file) =>
    files.lstat(file).then(
      (stat) => stat.isDirectory(),
      () => false,
    );

  const protectedList = (home) => [
    ...PROTECTED.map((entry) => path.join(home, entry)),
    ...protectedPaths().map((entry) => path.resolve(entry.replace(/^~(?=$|\/)/, home))),
  ];
  const isProtected = (file, home = homeDir) =>
    /\.photoslibrary(\/|$)/i.test(file) || protectedList(home).some((entry) => within(entry, file) || inside(file, entry));

  /** The real path, when it is inside the home folder and not protected, nor holds anything protected. */
  async function guard(file) {
    const real = await files.realpath(file).catch(() => null);
    if (!real) return null;
    const home = await files.realpath(homeDir).catch(() => homeDir);
    if (real === home || !inside(home, real) || isProtected(file) || isProtected(real, home)) return null;
    // A symlink would make the rule's name stand for something else, so only a path that is its own real path counts.
    const parent = await files.realpath(path.dirname(file)).catch(() => null);
    return parent && real === path.join(parent, path.basename(file)) ? real : null;
  }

  const size = async (list) =>
    (await Promise.all(list.map((file) => exec("du", ["-sk", file], { allowFailure: true }).then(parseDu, () => 0)))).reduce((a, b) => a + b, 0);

  const { projectItem } = createProjectRules({ files, git, size, now });

  async function safeItems() {
    const items = [];
    for (const rule of SAFE_RULES) {
      if (rule.platforms && !rule.platforms.includes(platform)) continue;
      const present = [];
      for (const relative of rule.paths) {
        const file = path.join(homeDir, relative);
        if (await isDirectory(file)) present.push(file);
      }
      const bytes = await size(present);
      if (present.length && bytes > 0) {
        items.push({
          id: `safe:${rule.id}`,
          group: "safe",
          title: rule.title,
          detail: rule.detail ?? short(homeDir, present[0]),
          paths: present,
          mode: "empty",
          bytes,
          on: true,
          lock: null,
        });
      }
    }
    return items;
  }

  async function installers() {
    const folder = path.join(homeDir, "Downloads");
    const found = [];
    for (const name of await files.readdir(folder).catch(() => [])) {
      if (!INSTALLER.test(name)) continue;
      const file = path.join(folder, name);
      const stat = await files.lstat(file).catch(() => null);
      if (stat?.isFile() && now() - stat.mtimeMs >= INSTALLER_AGE_DAYS * DAY) found.push(file);
    }
    if (!found.length) return [];
    return [
      {
        id: "review:installers",
        group: "review",
        title: `${found.length} installer${found.length === 1 ? "" : "s"} in Downloads`,
        detail: `.dmg, .pkg · ${Math.floor(INSTALLER_AGE_DAYS / 30)} months old`,
        paths: found,
        mode: "remove",
        bytes: await size(found),
        on: false,
        lock: null,
      },
    ];
  }

  let running = null;
  /** One check at a time: whoever asks while it runs gets the same answer. */
  function check() {
    running ??= scan().finally(() => (running = null));
    return running;
  }

  /** The last check when it is younger than `maxAgeMs`, else a new one. Opening the page and the background loop both come through here. */
  async function current(maxAgeMs) {
    return checked.at !== null && now() - checked.at <= maxAgeMs ? view() : check();
  }

  async function scan() {
    const list = await safeItems();
    if (trashDir) list.push(...(await installers()));
    for (const project of trashDir ? await projects().catch(() => []) : []) {
      const found = await projectItem(project).catch(() => null);
      if (found && found.bytes > 0) list.push(found);
    }
    for (const entry of list) if (!entry.lock && entry.paths.every((file) => isProtected(file))) entry.lock = "Protected";
    checked = { items: list, at: now() };
    return view();
  }

  const view = () => ({ items: checked.items.map(({ paths: _paths, mode: _mode, ...shown }) => shown), checkedAt: checked.at });

  async function readHistory() {
    const empty = { months: {}, lastClean: null };
    if (!historyFile) return empty;
    try {
      const saved = JSON.parse(await files.readFile(historyFile, "utf8"));
      return saved && typeof saved.months === "object" && saved.months !== null ? saved : empty;
    } catch {
      return empty;
    }
  }

  async function record(bytes) {
    if (!historyFile || bytes <= 0) return;
    const history = await readHistory();
    const month = new Date(now()).toISOString().slice(0, 7);
    history.months[month] = (history.months[month] ?? 0) + bytes;
    history.lastClean = now();
    await files.mkdir(path.dirname(historyFile), { recursive: true });
    const temp = `${historyFile}.${process.pid}.tmp`;
    await files.writeFile(temp, JSON.stringify(history));
    await files.rename(temp, historyFile);
  }

  async function toTrash(file) {
    await files.mkdir(trashDir, { recursive: true });
    const base = path.basename(file);
    let target = path.join(trashDir, base);
    for (let n = 2; await exists(target); n += 1) target = path.join(trashDir, `${base} ${n}`);
    await files.rename(file, target);
    return target;
  }

  async function clean(ids) {
    const wanted = new Set(Array.isArray(ids) ? ids : []);
    const results = [];
    let freed = 0;
    let trashed = 0;
    // What was offered may be hours old: the rules run again now, so a project edited since is locked by the time it is asked for.
    await check();
    for (const entry of checked.items.filter((candidate) => wanted.has(candidate.id))) {
      if (entry.lock) {
        results.push({ id: entry.id, state: "locked", reason: entry.lock });
        continue;
      }
      let bytes = 0;
      const moved = [];
      let failed = null;
      for (const file of entry.paths) {
        const real = await guard(file);
        if (!real) {
          failed = "Protected or gone";
          continue;
        }
        try {
          const before = await size([real]);
          if (entry.mode === "empty") for (const name of await files.readdir(real)) await files.rm(path.join(real, name), { recursive: true, force: true });
          else moved.push({ from: real, to: await toTrash(real) });
          bytes += before;
          if (entry.mode === "remove") trashed += before;
          else freed += before;
        } catch (error) {
          failed = error.message;
        }
      }
      if (moved.length) undoable.set(entry.id, moved);
      results.push({ id: entry.id, state: failed ? "partial" : "done", bytes, trashed: moved.length > 0, ...(failed ? { error: failed } : {}) });
    }
    await record(freed);
    await check();
    return { results, freed, trashed, ...view() };
  }

  async function undo(ids) {
    const restored = [];
    for (const id of Array.isArray(ids) ? ids : []) {
      for (const { from, to } of undoable.get(id) ?? []) {
        if (await exists(from)) continue;
        await files.rename(to, from);
        restored.push(id);
      }
      undoable.delete(id);
    }
    await check();
    return { restored, ...view() };
  }

  async function reveal(id) {
    const entry = checked.items.find((candidate) => candidate.id === id);
    if (!entry) throw new Error("That item isn't in the last check.");
    if (platform === "darwin") await exec("open", ["-R", entry.paths[0]], { allowFailure: true });
    else await exec("xdg-open", [path.dirname(entry.paths[0])], { allowFailure: true });
    return { id };
  }

  const canGo = () => checked.items.filter((entry) => !entry.lock).reduce((sum, entry) => sum + entry.bytes, 0);
  const safeIds = () => checked.items.filter((entry) => entry.group === "safe" && !entry.lock).map((entry) => entry.id);

  return {
    check,
    current,
    clean,
    undo,
    reveal,
    canGo,
    safeIds,
    isProtected,
    history: async () => {
      const history = await readHistory();
      const month = new Date(now()).toISOString().slice(0, 7);
      return { thisMonth: history.months[month] ?? 0, lastClean: history.lastClean };
    },
    view,
  };
}

/**
 * When the host checks the disk by itself: once `firstAfterMs` after it started, then every `everyMs`. `tick` is called on
 * the host's loop; it asks for a check when one is due and says nothing otherwise.
 */
function createBackgroundCheck({ check, now = Date.now, firstAfterMs, everyMs }) {
  const bornAt = now();
  let last = -Infinity;
  return {
    async tick() {
      if (now() - bornAt < firstAfterMs || now() - last < everyMs) return false;
      last = now();
      await check();
      return true;
    },
  };
}

module.exports = { createComputerDisk, createBackgroundCheck };
