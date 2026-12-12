const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { createFleetHost } = require("./fleet-host.cjs");
const { createFleetClient } = require("@milagre/shared/fleet");
const { writePrivate } = require("./relay-identity.cjs");

const phoneKey = "p".repeat(43);
const grant = (checked) => ({
  fleet: "fleet",
  secret: "secret",
  projects: ["/shared"],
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

async function host(t, { enabled, request }) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "milagre-fleet-host-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const now = Date.now();
  await writePrivate(path.join(dataDir, "fleet.json"), grant(now));
  await writePrivate(path.join(dataDir, "fleet-enabled.json"), enabled);
  const dropped = [];
  const synced = [];
  const fleet = createFleetHost({
    dataDir,
    request,
    now: () => now,
    phone: { dropFleetDevice: (key) => dropped.push(key), fleetRoute: async () => ({ hostId: "h" }) },
    computers: {
      syncFleet: async () => synced.push("sync"),
      pauseFleet: async () => synced.push("pause"),
    },
    projects: async () => [],
  });
  t.after(() => fleet.close());
  return { fleet, dropped, synced };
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
