const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createComputerDisk, createBackgroundCheck } = require("./computer-disk.cjs");

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 2);

function home(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "milagre-disk-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const put = (file, text = "x", daysOld = 0) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const at = (NOW - daysOld * DAY) / 1000;
  fs.utimesSync(file, at, at);
};
const du = async (_file, args) => `${args[1].includes("Downloads") || args[1].endsWith(".dmg") ? 200 : 1000}\t${args[1]}`;

function disk(dir, over = {}) {
  return createComputerDisk({ homeDir: dir, platform: "darwin", exec: du, now: () => NOW, historyFile: path.join(dir, "data", "history.json"), ...over });
}

test("caches and logs are offered checked, emptied on clean, the folder itself stays, and the month's total is kept", async (t) => {
  const dir = home(t);
  put(path.join(dir, "Library/Developer/Xcode/DerivedData/App-abc/Build/x.o"));
  put(path.join(dir, ".npm/_cacache/index/y"));
  const service = disk(dir);
  const { items } = await service.check();
  assert.deepEqual(
    items.map((i) => [i.id, i.group, i.on, i.lock]),
    [
      ["safe:xcode", "safe", true, null],
      ["safe:packages", "safe", true, null],
    ],
  );
  const done = await service.clean(["safe:xcode", "safe:packages"]);
  assert.equal(done.freed, 2000 * 1024);
  assert.equal(done.trashed, 0);
  assert.deepEqual(fs.readdirSync(path.join(dir, "Library/Developer/Xcode/DerivedData")), []);
  assert.equal((await service.history()).thisMonth, 2000 * 1024);
});

test("a damaged history file is started over instead of failing every disk command", async (t) => {
  const dir = home(t);
  put(path.join(dir, ".npm/_cacache/index/y"));
  put(path.join(dir, "data", "history.json"), '{"months":');
  const service = disk(dir);
  await service.check();
  assert.equal((await service.clean(["safe:packages"])).freed, 1000 * 1024);
  assert.equal((await service.history()).thisMonth, 1000 * 1024);
  assert.deepEqual(fs.readdirSync(path.join(dir, "data")), ["history.json"]);
});

test("protected places can never be selected: Photos, Keychains, Application Support, a parent that holds them, the home folder and the user's own list", async (t) => {
  const dir = home(t);
  const service = disk(dir, { protectedPaths: () => ["~/Work/keep"] });
  for (const file of [
    "Pictures/Photos Library.photoslibrary/database/x",
    "Library/Keychains",
    "Library/Application Support/App/db",
    "Library/Mail/V10",
    "Library/Developer/Xcode/Archives/2026",
    "Library/Containers/com.docker.docker/Data",
    "Work/keep/thing",
    "Library",
    "",
  ])
    assert.equal(service.isProtected(path.join(dir, file)), true, file);
  assert.equal(service.isProtected(path.join(dir, "Library/Developer/Xcode/DerivedData")), false);
  assert.equal(service.isProtected(path.join(dir, "Library/Logs")), false);
});

test("a user-protected folder is locked, and a symlink that leads into a protected place deletes nothing", async (t) => {
  const dir = home(t);
  put(path.join(dir, "Library/Developer/Xcode/DerivedData/a/b"));
  put(path.join(dir, "Library/Application Support/App/precious.db"), "keep");
  const protectedDerived = disk(dir, { protectedPaths: () => ["~/Library/Developer"] });
  assert.equal((await protectedDerived.check()).items[0].lock, "Protected");
  fs.mkdirSync(path.join(dir, "Library/Logs"), { recursive: true });
  fs.rmSync(path.join(dir, "Library/Logs"), { recursive: true });
  fs.symlinkSync(path.join(dir, "Library/Application Support"), path.join(dir, "Library/Logs"));
  const service = disk(dir);
  await service.check();
  assert.deepEqual((await service.clean(["safe:logs"])).results, [], "a link is not offered, so nothing is asked of it");
  assert.equal(fs.readFileSync(path.join(dir, "Library/Application Support/App/precious.db"), "utf8"), "keep");
});

test("only ids from the last check are acted on; a made-up path or id does nothing", async (t) => {
  const dir = home(t);
  put(path.join(dir, "keep-me.txt"), "mine");
  const service = disk(dir);
  await service.check();
  assert.deepEqual((await service.clean([path.join(dir, "keep-me.txt"), "safe:nope"])).results, []);
  assert.equal(fs.existsSync(path.join(dir, "keep-me.txt")), true);
});

test("installers older than 90 days go to the Trash, not deleted, and Undo puts them back", async (t) => {
  const dir = home(t);
  put(path.join(dir, "Downloads/Old.dmg"), "old", 120);
  put(path.join(dir, "Downloads/New.dmg"), "new", 10);
  put(path.join(dir, "Downloads/notes.txt"), "txt", 400);
  const service = disk(dir);
  const { items } = await service.check();
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].id, items[0].group, items[0].on, items[0].title], ["review:installers", "review", false, "1 installer in Downloads"]);
  const done = await service.clean(["review:installers"]);
  assert.equal(done.results[0].trashed, true);
  assert.equal(done.freed, 0, "a file in the Trash frees no space");
  assert.equal(done.trashed > 0, true);
  assert.equal(fs.existsSync(path.join(dir, "Downloads/Old.dmg")), false);
  assert.equal(fs.readFileSync(path.join(dir, ".Trash/Old.dmg"), "utf8"), "old");
  assert.equal(fs.existsSync(path.join(dir, "Downloads/New.dmg")), true);
  await service.undo(["review:installers"]);
  assert.equal(fs.readFileSync(path.join(dir, "Downloads/Old.dmg"), "utf8"), "old");
});

function project(dir, name, { age, status = "", ahead = "0" }) {
  const root = path.join(dir, "Code", name);
  put(path.join(root, "src/index.js"), "code", age);
  put(path.join(root, "node_modules/dep/index.js"), "dep", 0);
  const git = async (_cwd, args) => (args[0] === "ls-files" ? "src/index.js\0" : args[0] === "status" ? status : args[0] === "rev-list" ? ahead : "");
  return { root, git };
}

test("build folders of a project nobody touched in 14 days are offered; local edits, unpushed commits and this week's work lock the row with the reason", async (t) => {
  const dir = home(t);
  const cases = {
    dormant: { age: 48 },
    dirty: { age: 48, status: " M a.js" },
    unsent: { age: 48, ahead: "2" },
    fresh: { age: 2 },
    between: { age: 10 },
    noUpstream: { age: 48, ahead: "" },
  };
  const made = Object.fromEntries(Object.entries(cases).map(([name, options]) => [name, project(dir, name, options)]));
  const gits = new Map(Object.values(made).map((entry) => [entry.root, entry.git]));
  const service = disk(dir, { projects: async () => Object.values(made).map((entry) => entry.root), git: (cwd, args) => gits.get(cwd)(cwd, args) });
  const { items } = await service.check();
  const byTitle = Object.fromEntries(items.map((item) => [item.title, item]));
  assert.equal(byTitle.dormant.lock, null);
  assert.equal(byTitle.dormant.detail, "node_modules · untouched 48 days");
  assert.equal(byTitle.dirty.lock, "Has local edits");
  assert.equal(byTitle.unsent.lock, "Has commits that were not sent");
  assert.equal(byTitle.noUpstream.lock, "Has commits that were not sent");
  assert.equal(byTitle.fresh.lock, "Edited this week");
  assert.equal(byTitle.between, undefined, "7 to 14 days is neither offered nor locked");
  const result = await service.clean(items.map((item) => item.id));
  assert.deepEqual(
    result.results
      .filter((r) => r.state === "locked")
      .map((r) => r.reason)
      .sort(),
    ["Edited this week", "Has commits that were not sent", "Has commits that were not sent", "Has local edits"],
  );
  assert.equal(fs.existsSync(path.join(made.dormant.root, "node_modules")), false);
  assert.equal(fs.existsSync(path.join(made.dirty.root, "node_modules")), true);
  assert.equal(fs.existsSync(path.join(made.fresh.root, "node_modules")), true);
  assert.equal(fs.existsSync(path.join(made.dormant.root, "src/index.js")), true, "only the build folder moves");
});

test("a target folder counts only beside a Cargo.toml", async (t) => {
  const dir = home(t);
  const root = path.join(dir, "Code", "rust");
  put(path.join(root, "src/main.rs"), "x", 60);
  put(path.join(root, "target/debug/x"), "x");
  const service = disk(dir, {
    projects: async () => [root],
    git: async (_c, args) => (args[0] === "ls-files" ? "src/main.rs\0" : args[0] === "status" ? "" : "0"),
  });
  assert.deepEqual((await service.check()).items, []);
  put(path.join(root, "Cargo.toml"), "[package]", 60);
  const [offered] = (await service.check()).items;
  assert.equal(offered.detail, "target · untouched 60 days");
});

test("what was offered hours ago is checked again at clean time, so a project edited since is locked", async (t) => {
  const dir = home(t);
  const made = project(dir, "app", { age: 48 });
  let status = "";
  const service = disk(dir, { projects: async () => [made.root], git: (cwd, args) => (args[0] === "status" ? Promise.resolve(status) : made.git(cwd, args)) });
  const { items } = await service.check();
  assert.equal(items[0].lock, null);
  status = " M src/index.js";
  const { results } = await service.clean([items[0].id]);
  assert.deepEqual([results[0].state, results[0].reason], ["locked", "Has local edits"]);
  assert.equal(fs.existsSync(path.join(made.root, "node_modules")), true);
});

test("without a Trash to move to (Windows), only caches are offered", async (t) => {
  const dir = home(t);
  put(path.join(dir, ".npm/_cacache/x"));
  put(path.join(dir, "Downloads/Old.dmg"), "old", 200);
  const { items } = await disk(dir, { platform: "win32" }).check();
  assert.deepEqual(
    items.map((item) => item.id),
    ["safe:packages"],
  );
});

test("a symlink never stands for what it points to: a linked node_modules, installer or cache is not offered, and nothing behind it moves", async (t) => {
  const dir = home(t);
  put(path.join(dir, "Documents/thesis.docx"), "mine", 400);
  put(path.join(dir, "Code/app/src/index.js"), "code", 60);
  fs.symlinkSync(path.join(dir, "Documents"), path.join(dir, "Code/app/node_modules"));
  put(path.join(dir, "Downloads/keep.txt"), "x");
  fs.symlinkSync(path.join(dir, "Documents/thesis.docx"), path.join(dir, "Downloads/x.dmg"));
  fs.symlinkSync(path.join(dir, "Documents"), path.join(dir, ".npm"), "dir");
  const git = async (_c, args) => (args[0] === "ls-files" ? "src/index.js\0" : args[0] === "status" ? "" : "0");
  const service = disk(dir, { projects: async () => [path.join(dir, "Code/app")], git });
  const { items } = await service.check();
  assert.deepEqual(items, [], "nothing is offered through a link");
  assert.equal((await service.clean(["review:installers", "safe:packages"])).results.length, 0);
  assert.equal(fs.readFileSync(path.join(dir, "Documents/thesis.docx"), "utf8"), "mine");
});

test("a project whose git can't answer is not dropped: no upstream is locked as unsent work, and a folder that isn't a repository is not offered", async (t) => {
  const dir = home(t);
  const local = project(dir, "local-only", { age: 48 });
  const plain = project(dir, "not-a-repo", { age: 48 });
  const git = async (cwd, args) => (cwd === plain.root ? null : args[0] === "rev-list" ? null : local.git(cwd, args));
  const { items } = await disk(dir, { projects: async () => [local.root, plain.root], git }).check();
  assert.deepEqual(
    items.map((item) => [item.title, item.lock]),
    [["local-only", "Has commits that were not sent"]],
  );
});

test("the last check is reused while it is young, and two askers at once share one check", async (t) => {
  const dir = home(t);
  put(path.join(dir, ".npm/_cacache/x"));
  let clock = NOW;
  let runs = 0;
  const service = disk(dir, { now: () => clock, exec: async (...args) => (runs++, du(...args)) });
  const [a, b] = await Promise.all([service.check(), service.check()]);
  assert.equal(a.checkedAt, b.checkedAt);
  const afterFirst = runs;
  await service.current(30 * 60_000);
  assert.equal(runs, afterFirst, "a check from a moment ago answers");
  clock += 31 * 60_000;
  await service.current(30 * 60_000);
  assert.equal(runs > afterFirst, true, "an old check is made again");
});

test("the host checks the disk by itself: first a minute after it starts, then every 6 hours, never more often", async () => {
  let clock = 0;
  const checks = [];
  const background = createBackgroundCheck({ check: async () => checks.push(clock), now: () => clock, firstAfterMs: 60_000, everyMs: 6 * 3_600_000 });
  const ticks = [];
  for (const at of [0, 30_000, 61_000, 3_600_000, 6 * 3_600_000, 6 * 3_600_000 + 61_000, 12 * 3_600_000 + 100_000]) {
    clock = at;
    ticks.push(await background.tick());
  }
  assert.deepEqual(ticks, [false, false, true, false, false, true, true]);
  assert.deepEqual(checks, [61_000, 6 * 3_600_000 + 61_000, 12 * 3_600_000 + 100_000]);
});
