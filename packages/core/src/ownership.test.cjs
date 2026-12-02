const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { spawn, spawnSync } = require("node:child_process");
const { acquireOwnership, staleOwner, readMachine } = require("./ownership.cjs");

function lockFixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "milagre-owner-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return path.join(directory, "runtime.lock");
}
function writeOwner(lockPath, owner) {
  fs.mkdirSync(lockPath);
  const record = JSON.stringify(owner);
  fs.writeFileSync(path.join(lockPath, "owner.json"), record);
  return record;
}
const readOwner = (lockPath) => fs.readFileSync(path.join(lockPath, "owner.json"), "utf8");

test("a lock left by an owner that exited uncleanly is taken over", (t) => {
  const lockPath = lockFixture(t);
  const result = spawnSync(
    process.execPath,
    ["-e", "require(process.argv[1]).acquireOwnership(process.argv[2]);", require.resolve("./ownership.cjs"), lockPath],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  const crashed = JSON.parse(readOwner(lockPath));
  assert.deepEqual(staleOwner(lockPath), crashed);
  const owner = acquireOwnership(lockPath);
  assert.equal(JSON.parse(readOwner(lockPath)).pid, process.pid);
  owner.release();
  assert.equal(fs.existsSync(lockPath), false);
  assert.equal(fs.existsSync(`${lockPath}.takeover`), false);
});

test("a live owner keeps its lock", async (t) => {
  const lockPath = lockFixture(t);
  const child = spawn(
    process.execPath,
    [
      "-e",
      'require(process.argv[1]).acquireOwnership(process.argv[2]); console.log("owned"); setInterval(() => {}, 1000);',
      require.resolve("./ownership.cjs"),
      lockPath,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  t.after(() => child.kill("SIGKILL"));
  await once(child.stdout, "data");
  const before = readOwner(lockPath);
  assert.equal(staleOwner(lockPath), null);
  assert.throws(() => acquireOwnership(lockPath), /already owned.*owner.json/s);
  assert.equal(readOwner(lockPath), before);
});

test("a reused pid is not mistaken for the owner", (t) => {
  const lockPath = lockFixture(t);
  // This test's own process is alive, but started long after this owner did: the owner is gone and its pid reused.
  writeOwner(lockPath, { pid: process.pid, token: "reused", startedAt: "2000-01-01T00:00:00.000Z", host: os.hostname() });
  assert.equal(staleOwner(lockPath)?.token, "reused");
  acquireOwnership(lockPath).release();
});

test("an unclear lock stays: another computer's, a live process that may own it, no pid, no record yet", (t) => {
  const lockPath = lockFixture(t);
  const dead = 2147483647;
  for (const owner of [
    { pid: dead, token: "remote", startedAt: "2000-01-01T00:00:00.000Z", host: `not-${os.hostname()}` },
    { pid: process.pid, token: "live", startedAt: new Date().toISOString() },
    { token: "no-pid", startedAt: "2000-01-01T00:00:00.000Z" },
  ]) {
    const record = writeOwner(lockPath, owner);
    assert.equal(staleOwner(lockPath), null, owner.token);
    assert.throws(() => acquireOwnership(lockPath), /already owned/);
    assert.equal(readOwner(lockPath), record);
    fs.rmSync(lockPath, { recursive: true });
  }
  fs.mkdirSync(lockPath);
  assert.equal(staleOwner(lockPath), null, "a lock whose owner is still writing its record");
  assert.throws(() => acquireOwnership(lockPath), /already owned/);
  assert.ok(fs.existsSync(lockPath));
});

test("an empty lock older than a minute was abandoned mid-write and is taken over", (t) => {
  const lockPath = lockFixture(t);
  fs.mkdirSync(lockPath);
  const old = new Date(Date.now() - 120_000);
  fs.utimesSync(lockPath, old, old);
  const ownership = acquireOwnership(lockPath);
  assert.equal(JSON.parse(readOwner(lockPath)).pid, process.pid);
  ownership.release();
});

test("release is idempotent and cannot remove a replacement ownership record", (t) => {
  const lockPath = lockFixture(t);
  const first = acquireOwnership(lockPath);
  first.release();
  const second = acquireOwnership(lockPath);
  first.release();
  assert.throws(() => acquireOwnership(lockPath), /already owned/);
  second.release();
  assert.equal(fs.existsSync(lockPath), false);
});

test("release succeeds when the ownership record was already removed", (t) => {
  const lockPath = lockFixture(t);
  const ownership = acquireOwnership(lockPath);
  fs.unlinkSync(path.join(lockPath, "owner.json"));
  ownership.release();
  ownership.release();
  // The empty lock is taken over once it is old enough to be abandoned.
  const old = new Date(Date.now() - 120_000);
  fs.utimesSync(lockPath, old, old);
  acquireOwnership(lockPath).release();
});

test("an old record from this computer is stale once its process is gone, whatever its hostname was then", (t) => {
  const lockPath = lockFixture(t);
  const dead = 2147483647;
  // The Mac Studio's hostname changed between releases, from its Bonjour name to its MAC address.
  const machine = readMachine({
    platform: "darwin",
    hostname: () => "1a:e1:86:85:a9:cc",
    networkInterfaces: () => ({ en0: [{ mac: "1a:e1:86:85:a9:cc", internal: false }] }),
    execFileSyncImpl: (command, args) =>
      command === "scutil" ? (args[1] === "LocalHostName" ? "RDPs-Mac-Studio\n" : "") : '"IOPlatformUUID" = "MAC-STUDIO"\n',
  });
  assert.equal(machine.id, "MAC-STUDIO");
  for (const host of ["RDPs-Mac-Studio.local", "rdps-mac-studio", "1A-E1-86-85-A9-CC"]) {
    writeOwner(lockPath, { pid: dead, token: host, startedAt: "2000-01-01T00:00:00.000Z", host });
    assert.equal(staleOwner(lockPath, { machine })?.token, host);
    fs.rmSync(lockPath, { recursive: true });
  }
  writeOwner(lockPath, { pid: dead, token: "renamed", startedAt: "2000-01-01T00:00:00.000Z", host: "anything", machine: "MAC-STUDIO" });
  assert.equal(staleOwner(lockPath, { machine })?.token, "renamed", "the hardware id decides when the record has one");
  fs.rmSync(lockPath, { recursive: true });
  const unknown = { id: null, names: machine.names };
  writeOwner(lockPath, { pid: dead, token: "unread-id", startedAt: "2000-01-01T00:00:00.000Z", host: "RDPs-Mac-Studio.local", machine: "MAC-STUDIO" });
  assert.equal(staleOwner(lockPath, { machine: unknown }), null, "a record with a hardware id stays when this computer's can't be read");
  fs.rmSync(lockPath, { recursive: true });
  for (const owner of [
    { pid: dead, token: "other-mac", startedAt: "2000-01-01T00:00:00.000Z", host: "RDPs-Mac-Studio.local", machine: "OTHER" },
    { pid: dead, token: "other-name", startedAt: "2000-01-01T00:00:00.000Z", host: "RDPs-MacBook.local" },
  ]) {
    writeOwner(lockPath, owner);
    assert.equal(staleOwner(lockPath, { machine }), null, owner.token);
    fs.rmSync(lockPath, { recursive: true });
  }
});

test("a new record carries this computer's hardware id", (t) => {
  const lockPath = lockFixture(t);
  const ownership = acquireOwnership(lockPath);
  t.after(() => ownership.release());
  const { id } = readMachine();
  if (id) assert.equal(JSON.parse(readOwner(lockPath)).machine, id);
});
