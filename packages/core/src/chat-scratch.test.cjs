const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { MAX_IDLE_MS, createChatScratch, scratchInstructions, withScratch, withoutScratch } = require("./chat-scratch.cjs");
const { SessionManager } = require("./agents/session-manager.cjs");

const tempRoot = async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "milagre-scratch-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return path.join(root, "scratch");
};
const exists = (file) =>
  fs.stat(file).then(
    () => true,
    () => false,
  );

test("each Chat gets its own scratch folder, made on demand and removed with the Chat", async (t) => {
  const scratch = createChatScratch({ root: await tempRoot(t) });
  const a = await scratch.prepare("/repo#1");
  const b = await scratch.prepare("/repo#2");
  assert.notEqual(a, b);
  assert.equal(path.dirname(a), scratch.root);
  assert.equal(await scratch.prepare("/repo#1"), a);
  await fs.writeFile(path.join(a, "dump.json"), "{}");
  await scratch.remove("/repo#1");
  assert.equal(await exists(a), false);
  assert.equal(await exists(b), true);
});

test("the sweep deletes only scratch folders no agent started in for 30 days", async (t) => {
  let clock = Date.now();
  const scratch = createChatScratch({ root: await tempRoot(t), now: () => clock });
  const old = await scratch.prepare("old");
  clock += MAX_IDLE_MS + 60_000;
  const fresh = await scratch.prepare("fresh");
  const stranger = path.join(scratch.root, "notes");
  await fs.mkdir(stranger);
  await fs.utimes(stranger, new Date(0), new Date(0));
  assert.equal(await scratch.sweep(), 1);
  assert.equal(await exists(old), false);
  assert.equal(await exists(fresh), true);
  assert.equal(await exists(stranger), true, "a folder Milagre didn't name stays");
});

test("a scratch folder is private to its owner, even one made before", { skip: process.platform === "win32" && "POSIX modes" }, async (t) => {
  const scratch = createChatScratch({ root: await tempRoot(t) });
  const folder = scratch.folderFor("/repo#1");
  await fs.mkdir(folder, { recursive: true, mode: 0o755 });
  await fs.chmod(folder, 0o755);
  await scratch.prepare("/repo#1");
  assert.equal((await fs.stat(folder)).mode & 0o777, 0o700);
});

test("a deleted Chat's scratch folder is not made again by a late start", async (t) => {
  const scratch = createChatScratch({ root: await tempRoot(t) });
  const folder = await scratch.prepare("/repo#1");
  await scratch.remove("/repo#1");
  assert.equal(await scratch.prepare("/repo#1"), null);
  assert.equal(await exists(folder), false);
});

test("the sweep never deletes a folder a turn prepares while it runs", async (t) => {
  let clock = Date.now();
  const scratch = createChatScratch({ root: await tempRoot(t), now: () => clock });
  await scratch.prepare("old");
  clock += MAX_IDLE_MS + 60_000;
  const [, folder] = await Promise.all([scratch.sweep(), scratch.prepare("old")]);
  assert.equal(await exists(folder), true);
});

test("the agent's environment points its temporary directory at the scratch folder", () => {
  const env = withScratch({ PATH: "/bin", TMPDIR: "/var/tmp" }, "/home/me/.milagre/scratch/abc");
  assert.deepEqual(env, {
    PATH: "/bin",
    MILAGRE_SCRATCH: "/home/me/.milagre/scratch/abc",
    TMPDIR: "/home/me/.milagre/scratch/abc",
    TEMP: "/home/me/.milagre/scratch/abc",
    TMP: "/home/me/.milagre/scratch/abc",
  });
  const unchanged = { PATH: "/bin" };
  assert.equal(withScratch(unchanged, null), unchanged);
});

test("a process several Chats share gets back the computer's temporary directory, not one Chat's scratch folder", () => {
  const folder = "/home/me/.milagre/scratch/abc";
  const env = withScratch({ PATH: "/bin", TMPDIR: "/var/tmp" }, folder);
  assert.deepEqual(withoutScratch(env, { TMPDIR: "/var/tmp", TEMP: "C:\\Temp" }), { PATH: "/bin", TMPDIR: "/var/tmp", TEMP: "C:\\Temp" });
  const own = { PATH: "/bin", TMPDIR: "/custom" };
  assert.equal(withoutScratch(own), own);
});

test("the instructions name the folder, and on Windows warn against /tmp inside scripts", () => {
  const mac = scratchInstructions("/Users/me/.milagre/scratch/abc", "darwin");
  assert.match(mac, /\/Users\/me\/\.milagre\/scratch\/abc/);
  assert.match(mac, /home folder/);
  assert.doesNotMatch(mac, /Git Bash/);
  const windows = scratchInstructions("C:\\Users\\me\\.milagre\\scratch\\abc", "win32");
  assert.match(windows, /C:\/Users\/me\/\.milagre\/scratch\/abc/);
  assert.match(windows, /never \/tmp/);
  assert.equal(scratchInstructions(null), "");
});

test("a Chat's agent writes in its scratch folder, is told about it and has it as its temporary directory", async (t) => {
  const scratch = createChatScratch({ root: await tempRoot(t), platform: "darwin" });
  // Real folders: the workspace check resolves every root on disk.
  const repo = path.join(path.dirname(scratch.root), "repo");
  const other = path.join(path.dirname(scratch.root), "other");
  await fs.mkdir(repo);
  await fs.mkdir(other);
  const created = [];
  const manager = new SessionManager({
    send: () => {},
    scratch,
    createSession: (provider, options) => {
      const session = { options, closed: false, startTurn: async () => ({ turnId: "t1" }), close: async () => {} };
      created.push(session);
      return session;
    },
  });
  await manager.startTurn({ chatId: "/repo#1", provider: "claude", cwd: repo, prompt: "hi", workspaceRoots: [repo] });
  const folder = scratch.folderFor("/repo#1");
  const { options } = created[0];
  assert.equal(await exists(folder), true);
  assert.deepEqual(options.workspaceRoots, [repo], "the scratch folder is not one of the Chat's Worktrees");
  assert.deepEqual(options.access.roots, [repo]);
  assert.deepEqual(options.access.writable(), [repo, folder]);
  assert.equal(options.access.contains([path.join(folder, "q.json")]), true);
  assert.equal(options.env.MILAGRE_SCRATCH, folder);
  assert.equal(options.env.TMPDIR, folder);
  assert.match(options.workspaceInstructions, /Scratch folder/);

  manager.updateWorkspace("/repo#1", { workspaceRoots: [repo, other] });
  assert.equal(options.access.contains([path.join(folder, "q.json")]), true, "a workspace change keeps the scratch folder");

  const advisor = await manager.withChatScratch("/repo#1", { cwd: repo, workspaceRoots: [repo], env: { PATH: "/bin" } });
  assert.deepEqual(advisor.workspaceRoots, [repo]);
  assert.deepEqual(advisor.access.writable(), [repo, folder]);
  assert.equal(advisor.env.MILAGRE_SCRATCH, folder);

  await manager.removeScratch("/repo#1");
  assert.equal(await exists(folder), false);
});

test("a Chat still starts when its scratch folder can't be made, and gets it once it can", async (t) => {
  t.mock.method(console, "warn", () => {});
  let full = true;
  const created = [];
  const manager = new SessionManager({
    send: () => {},
    scratch: {
      prepare: async () => (full ? Promise.reject(new Error("disk full")) : "/scratch/1"),
      instructions: () => "Scratch folder",
      remove: async () => {},
    },
    createSession: (provider, options) => {
      const session = {
        options,
        closed: false,
        startTurn: async () => ({ turnId: "t1" }),
        close: async () => {
          session.closed = true;
        },
      };
      created.push(session);
      return session;
    },
  });
  const turn = { chatId: "/repo#1", provider: "claude", cwd: "/repo", prompt: "hi", env: { PATH: "/bin" } };
  await manager.startTurn(turn);
  assert.equal(created[0].options.env.MILAGRE_SCRATCH, undefined);
  assert.equal(created[0].options.access.writable(), undefined);

  full = false;
  await manager.startTurn(turn);
  assert.equal(created.length, 2, "the idle session restarts to learn about its folder");
  assert.equal(created[0].closed, true);
  assert.equal(created[1].options.env.MILAGRE_SCRATCH, "/scratch/1");

  await manager.startTurn(turn);
  assert.equal(created.length, 2, "the same folder keeps the session");
});
