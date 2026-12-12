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

async function host(t, { enabled, request }) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "milagre-fleet-host-"));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const now = Date.now();
  await writePrivate(path.join(dataDir, "fleet.json"), grant(now));
  await writePrivate(path.join(dataDir, "fleet-enabled.json"), enabled);
  const dropped = [];
  const fleet = createFleetHost({
    dataDir,
    request,
    now: () => now,
    phone: { dropFleetDevice: (key) => dropped.push(key), fleetRoute: async () => ({ hostId: "h" }) },
    computers: { syncFleet: async () => {} },
    projects: async () => [],
  });
  t.after(() => fleet.close());
  return { fleet, dropped };
}

test("turning Fleet on tracks cached grants, so turning it off drops them even when the directory is down", async (t) => {
  const { fleet, dropped } = await host(t, {
    enabled: false,
    request: async () => {
      throw Object.assign(new Error("down"), { status: 503 });
    },
  });
  await fleet.setting(true);
  assert.ok(fleet.access(phoneKey, "phone"));
  await fleet.setting(false);
  assert.deepEqual(dropped, [phoneKey]);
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
