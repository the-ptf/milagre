const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createFleetHost } = require("./fleet-host.cjs");
const { createFleetClient } = require("@milagre/shared/fleet");
const { boxKeyPair } = require("@milagre/shared/relay-crypto");
const { randomBytes } = require("node:crypto");
const { writePrivate } = require("./relay-identity.cjs");

const phoneKey = "p".repeat(43);
const ownKeys = boxKeyPair(randomBytes);
const device = { random: randomBytes, keys: async () => ownKeys };
const grant = (checked) => ({
  fleet: "fleet",
  secret: "5".repeat(64),
  excluded: [],
  migrated: [],
  checked,
  snapshot: {
    me: "mac",
    members: [
      { id: "mac", kind: "computer", key: "m".repeat(43), host: { hostId: "h" }, scope: "all", access: "full" },
      { id: "phone", kind: "phone", key: phoneKey, host: null, scope: "all", access: "full" },
    ],
  },
});

async function waitFor(check) {
  const until = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > until) throw new Error("Condition was not met");
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function host(t, { enabled, request, state = grant, list = [{ path: "/shared" }], enablePhone, phoneError } = {}) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "milagre-fleet-host-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const now = Date.now();
  await writePrivate(path.join(dataDir, "fleet.json"), state(now));
  await writePrivate(path.join(dataDir, "fleet-enabled.json"), enabled);
  const dropped = [];
  const synced = [];
  const fleet = createFleetHost({
    dataDir,
    request,
    now: () => now,
    phone: {
      dropFleetDevice: (key) => dropped.push(key),
      fleetRoute: async () => ({ hostId: "h" }),
      status: () => (phoneError ? { enabled: true, state: "error" } : { enabled: !enablePhone }),
      setEnabled: async () => enablePhone?.push("on"),
      settled: async () => {},
    },
    computers: {
      identity: device.keys,
      syncFleet: async () => synced.push("sync"),
      pauseFleet: async () => synced.push("pause"),
    },
    projects: async () => {
      if (list.failing) throw new Error("Project registry unavailable");
      return list;
    },
  });
  t.after(() => fleet.close());
  return { fleet, dropped, synced, list };
}

test("turning Fleet on tracks cached grants, so turning it off drops them even when the directory is down", async (t) => {
  const { fleet, dropped, synced } = await host(t, {
    enabled: false,
    request: async () => {
      throw Object.assign(new Error("down"), { status: 503 });
    },
  });
  await fleet.setting(true);
  await waitFor(() => fleet.access(phoneKey, "phone"));
  await fleet.setting(false);
  assert.deepEqual(dropped, [phoneKey]);
  assert.equal(synced.at(-1), "pause", "Fleet computers are paused, keeping their ids");
});

test("a grant the directory rejects is discarded from disk when saving the cleared state fails", async () => {
  let disk = grant(Date.now());
  const client = createFleetClient({
    ...device,
    read: async () => disk,
    write: async () => {
      throw new Error("disk full");
    },
    discard: async () => {
      disk = null;
    },
    request: async () => {
      throw Object.assign(new Error("removed"), { status: 403 });
    },
  });
  await assert.rejects(client.command({ op: "read" }), /removed/);
  assert.equal(disk, null);
  assert.equal(client.access(phoneKey, "phone"), null);
});

test("after a restart, a cached grant waits for the directory's answer and is only served when the directory can't be reached", async () => {
  const rejected = createFleetClient({
    ...device,
    read: async () => grant(Date.now()),
    write: async () => {
      throw new Error("read-only");
    },
    discard: async () => {
      throw new Error("read-only");
    },
    request: async () => {
      throw Object.assign(new Error("removed"), { status: 403 });
    },
  });
  await rejected.command({ op: "local" });
  assert.equal(rejected.access(phoneKey, "phone"), null, "not served before the directory answers");
  await assert.rejects(rejected.command({ op: "read" }));
  assert.equal(rejected.access(phoneKey, "phone"), null);

  const offline = createFleetClient({
    ...device,
    read: async () => grant(Date.now()),
    write: async () => {},
    request: async () => {
      throw new Error("offline");
    },
  });
  await offline.command({ op: "local" });
  assert.equal(offline.access(phoneKey, "phone"), null);
  await assert.rejects(offline.command({ op: "read" }), /offline/);
  assert.ok(offline.access(phoneKey, "phone"), "the cached grant keeps working while the directory is unreachable");
});

test("reads that overlap share one directory request, so an action waits behind at most one", async () => {
  let requests = 0;
  let release;
  const client = createFleetClient({
    ...device,
    read: async () => grant(Date.now()),
    write: async () => {},
    request: async (fleet, secret, command) => {
      requests++;
      if (command.op === "read") await new Promise((resolve) => (release = resolve));
      return grant(Date.now()).snapshot;
    },
  });
  await client.command({ op: "local" });
  const reads = [client.command({ op: "read" }), client.command({ op: "read" }), client.command({ op: "read" })];
  const local = await client.command({ op: "local" });
  assert.equal(local.fleet, "fleet", "a local view doesn't wait behind the directory");
  await waitFor(() => release);
  release();
  await Promise.all(reads);
  assert.equal(requests, 1);
});

function hostless(checked) {
  const state = grant(checked);
  state.snapshot.members[0].host = null;
  return state;
}

function directory(sent) {
  let host = null;
  return async (fleet, secret, command) => {
    sent.push(command);
    if (command.op === "host") host = command.host;
    const snapshot = grant(Date.now()).snapshot;
    snapshot.members[0].host = host;
    return snapshot;
  };
}

test("a fresh member shares every Project and publishes its route without choosing any", async (t) => {
  const sent = [];
  const turnedOn = [];
  const list = [{ path: "/a" }, { path: "/b" }];
  const { fleet, synced } = await host(t, { enabled: true, request: directory(sent), state: hostless, list, enablePhone: turnedOn });
  await waitFor(() => synced.includes("sync"));
  assert.ok(sent.some((c) => c.op === "host" && c.host?.hostId === "h"));
  assert.deepEqual(turnedOn, ["on"], "Phone & sharing turns on by itself");
  await waitFor(() => fleet.access(phoneKey, "phone"));
  assert.deepEqual(fleet.access(phoneKey, "phone").projects, ["/a", "/b"]);
});

test("excluding a Project removes it from the grant, and Projects created later are shared", async (t) => {
  const sent = [];
  const { fleet, list } = await host(t, { enabled: true, request: directory(sent), list: [{ path: "/a" }, { path: "/b" }] });
  await waitFor(() => fleet.access(phoneKey, "phone")?.projects.length === 2);
  assert.equal(fleet.access(phoneKey, "phone").allProjects, true);
  await fleet.command({ op: "exclude", excluded: ["/b"] });
  assert.equal(fleet.access(phoneKey, "phone").allProjects, false);
  assert.deepEqual(fleet.access(phoneKey, "phone").projects, ["/a"]);
  list.push({ path: "/c" });
  await fleet.setting(false);
  await fleet.setting(true);
  await waitFor(() => fleet.access(phoneKey, "phone")?.projects.length === 2);
  assert.deepEqual(fleet.access(phoneKey, "phone").projects, ["/a", "/c"]);
  await fleet.command({ op: "exclude", excluded: ["/a", "/b", "/c"] });
  assert.deepEqual(
    sent.findLast((c) => c.op === "host"),
    { op: "host", host: null, have: 0 },
  );
});

test("a saved list of shared Projects migrates to sharing everything", async () => {
  for (const projects of [[], ["/a"]]) {
    const client = createFleetClient({
      ...device,
      read: async () => ({ ...grant(Date.now()), excluded: undefined, projects }),
      write: async () => {},
      request: async () => grant(Date.now()).snapshot,
      shared: () => ["/a", "/b"],
    });
    const state = await client.command({ op: "local" });
    assert.deepEqual(state.excluded, []);
    assert.equal("projects" in state, false);
    await client.command({ op: "read" });
    assert.deepEqual(client.access(phoneKey, "phone").projects, ["/a", "/b"]);
  }
});

test("an exclusion leaves the grant at once, even when the Project registry can't be read", async (t) => {
  const sent = [];
  const { fleet, list } = await host(t, { enabled: true, request: directory(sent), list: [{ path: "/a" }, { path: "/b" }] });
  await waitFor(() => sent.some((c) => c.op === "host") && fleet.access(phoneKey, "phone")?.projects.length === 2);
  list.failing = true;
  await assert.rejects(fleet.command({ op: "exclude", excluded: ["/a"] }));
  assert.deepEqual(fleet.access(phoneKey, "phone").projects, ["/b"]);
});

test("a Phone & sharing that failed to start is started again when the computer shares Projects", async (t) => {
  const turnedOn = [];
  const { synced } = await host(t, { enabled: true, request: directory([]), state: hostless, list: [{ path: "/a" }], enablePhone: turnedOn, phoneError: true });
  await waitFor(() => synced.includes("sync"));
  assert.deepEqual(turnedOn, ["on"]);
});
