const fs = require("node:fs/promises");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { assertPrivate } = require("@milagre/core/private-files");
const { createFleetClient, localFleetRequest, fleetDestinations, FLEET_LEASE_MS } = require("@milagre/shared/fleet");
const { b64url } = require("@milagre/shared/relay-crypto");
const { writePrivate } = require("./relay-identity.cjs");
const { computerName } = require("./mobile-pairing.cjs");

function createFleetHost({ dataDir, phone, computers, projects, chatsHome, onSetting, request, now = Date.now }) {
  const file = path.join(dataDir, "fleet.json");
  const settingsFile = path.join(dataDir, "fleet-enabled.json");
  let enabled = false;
  try {
    enabled = JSON.parse(require("node:fs").readFileSync(settingsFile, "utf8")) === true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  let timer;
  let previous = new Map();
  let refreshing = false;
  let closed = false;
  let expiry;
  let shared = [];
  let home = null;
  const client = createFleetClient({
    random: randomBytes,
    now,
    request: request ?? localFleetRequest(process.env.MILAGRE_FLEET_DIRECTORY_URL),
    async read() {
      try {
        assertPrivate(file);
        return JSON.parse(await fs.readFile(file, "utf8"));
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
        return null;
      }
    },
    write: (state) => writePrivate(file, state),
    discard: () => fs.rm(file, { force: true }),
    identity: async () => ({
      key: b64url((await computers.identity()).publicKey),
      kind: "computer",
      name: computerName(),
      host: null,
    }),
    keys: () => computers.identity(),
    changed: track,
    shared: () => shared,
  });
  async function refreshShared() {
    const excluded = new Set(client.view().excluded);
    const next = (await projects()).map((p) => p.path).filter((project) => !excluded.has(project));
    home = (await chatsHome?.())?.path ?? null;
    const changed = JSON.stringify(next) !== JSON.stringify(shared);
    shared = next;
    if (changed) track();
  }
  async function publishRoute() {
    await refreshShared();
    const phoneState = phone.status();
    if (shared.length && (!phoneState.enabled || phoneState.state === "error")) {
      await phone.setEnabled(true, { pairing: false });
      await phone.settled();
    }
    return shared.length ? await phone.fleetRoute() : null;
  }
  async function announce(snapshot) {
    const me = snapshot?.members?.find((m) => m.id === snapshot.me);
    if (!me) return;
    const route = await publishRoute();
    if (JSON.stringify(route) !== JSON.stringify(me.host)) await client.command({ op: "host", host: route });
  }
  function track() {
    if (closed || !enabled) return;
    const snapshot = client.view().snapshot;
    const current = new Map();
    for (const member of snapshot?.members ?? []) {
      const access = client.access(member.key, member.kind);
      if (access) current.set(member.key, JSON.stringify([access.access, access.projects]));
    }
    for (const [key, permissions] of previous) if (current.get(key) !== permissions) phone.dropFleetDevice(key);
    previous = current;
    clearTimeout(expiry);
    const until = client.view().checked + FLEET_LEASE_MS;
    if (current.size && until > now()) {
      expiry = setTimeout(() => {
        for (const key of previous.keys()) phone.dropFleetDevice(key);
      }, until - now());
      expiry.unref();
    }
  }
  function syncComputers(state) {
    if (!enabled) return computers.pauseFleet();
    if (!state?.snapshot?.members) return computers.syncFleet([]);
    if (now() < state.checked || now() - state.checked >= FLEET_LEASE_MS) return computers.pauseFleet();
    return computers.syncFleet(fleetDestinations(state, now()));
  }
  async function command(input) {
    if (!input || typeof input.op !== "string") throw new Error("Choose a Fleet action.");
    if (input.op === "exclude") {
      const current = await client.command({ op: "local" });
      if (!current.snapshot?.members) throw new Error("Join a fleet first.");
      if (!Array.isArray(input.excluded) || !input.excluded.every((p) => typeof p === "string")) throw new Error("Choose local Projects.");
      await client.command(input);
      const excluded = new Set(input.excluded);
      shared = shared.filter((project) => !excluded.has(project));
      track();
      const host = await publishRoute();
      if (shared.length && !host) throw new Error("Turn on Phone & sharing before sharing Projects.");
      return client.command({ op: "host", host });
    }
    if (input.op === "host") throw new Error("Choose the Projects to keep on this computer only.");
    if (input.op === "migrate") {
      const state = await client.command({ op: "local" });
      const keys = input.keys ?? [input.key];
      if (!Array.isArray(keys) || !keys.length || keys.length > 64) throw new Error("Choose paired devices.");
      const pairs = await phone.devices();
      for (const key of keys) {
        const member = state.snapshot?.members?.find((m) => m.key === key);
        if (!member || !client.access(key, member.kind) || (!state.migrated.includes(key) && !pairs.some((d) => d.key === key)))
          throw new Error("Approve each selected device for this computer first.");
      }
      await client.command({ op: "migrate", keys });
      for (const key of keys) await phone.removeDevice(key);
      return client.view();
    }
    let state = await client.command(input);
    if (input.op !== "local") {
      await announce(state.snapshot).catch(() => {});
      state = state.link ? { ...client.view(), link: state.link, until: state.until } : client.view();
      await syncComputers(state);
    }
    return state;
  }
  let operations = Promise.resolve();
  function serial(work) {
    const next = operations.then(work);
    operations = next.catch(() => {});
    return next;
  }
  const refresh = async () => {
    if (closed || !enabled || refreshing) return;
    refreshing = true;
    try {
      await serial(async () => {
        if (closed || !enabled) return;
        const state = await client.command({ op: "local" });
        if (state.fleet) {
          await refreshShared();
          try {
            const current = await client.command({ op: "read" });
            await announce(current.snapshot);
          } finally {
            if (!closed) await syncComputers(client.view());
          }
        }
      });
    } finally {
      refreshing = false;
    }
  };
  function startRefresh() {
    timer = setInterval(() => void refresh().catch(() => {}), 15000);
    timer.unref();
    void refresh().catch(() => {});
  }
  if (enabled) startRefresh();
  else
    void serial(async () => {
      await client.command({ op: "local" });
      await computers.pauseFleet();
    }).catch(() => {});

  async function setting(next) {
    if (next == null || next === enabled) return enabled;
    if (typeof next !== "boolean") throw new Error("Choose whether to enable Fleet.");
    await writePrivate(settingsFile, next);
    enabled = next;
    onSetting?.(enabled);
    if (enabled) {
      await client.command({ op: "local" });
      await refreshShared().catch(() => {});
      track();
      startRefresh();
    } else {
      clearInterval(timer);
      clearTimeout(expiry);
      for (const key of previous.keys()) phone.dropFleetDevice(key);
      previous.clear();
      await computers.pauseFleet();
    }
    return enabled;
  }
  function requireEnabled(work) {
    return serial(() => {
      if (!enabled) throw new Error("Turn on Fleet in Settings › Church on this device.");
      return work();
    });
  }
  async function connect(id) {
    let state;
    try {
      state = await client.command({ op: "read" });
    } catch (error) {
      if (error.status === 403) throw error;
      state = await client.command({ op: "local" });
    }
    const destinations = fleetDestinations(state, now());
    const member = destinations.find((m) => m.id === id);
    if (!member) throw new Error("This computer is outside your Fleet access or its access has expired.");
    await computers.syncFleet(destinations);
    await computers.invoke("computers:set-enabled", [true]);
    const saved = (await computers.invoke("computers:list", [])).computers.find((c) => c.hostId === member.host.hostId);
    if (!saved) throw new Error("This computer is no longer available.");
    return saved;
  }
  return {
    enabled: () => enabled,
    setting: (next) => serial(() => setting(next)),
    command: (input) => requireEnabled(() => command(input)),
    connect: (id) => requireEnabled(() => connect(id)),
    access(key, kind) {
      const granted = enabled ? client.access(key, kind) : null;
      if (granted?.access !== "full") return granted;
      const projects = home ? [...granted.projects, home] : granted.projects;
      return { ...granted, projects, allProjects: client.view().excluded.length === 0 };
    },
    migrated: (key) => client.view().migrated.includes(key),
    close: () => {
      closed = true;
      clearTimeout(expiry);
      clearInterval(timer);
    },
  };
}
module.exports = { createFleetHost };
