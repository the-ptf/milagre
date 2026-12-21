// Oracle for tests/node_profile.rs: the Node daemon's own pairing store and phone channels, run on throwaway data
// directories with fake bridge, relay and LAN hosts (nothing listens, nothing dials). Prints one JSON line.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const daemon = path.join(__dirname, "../../../apps/daemon/src");
const { createPhone } = require(path.join(daemon, "phone.cjs"));
const { createDevices } = require(path.join(daemon, "devices.cjs"));
const identityStore = require(path.join(daemon, "relay-identity.cjs"));
const { createPhoneChannels, frame } = require(path.join(daemon, "phone-channels.cjs"));
const nacl = require("tweetnacl");
assert.equal(require("tweetnacl/package.json").version, "1.0.3");

const OPEN = 1,
  DATA = 2;
const random = (n) => new Uint8Array(randomBytes(n));
const [command, dir, ...args] = process.argv.slice(2);
const read = (file) => (fs.existsSync(path.join(dir, file)) ? fs.readFileSync(path.join(dir, file), "utf8") : null);

async function phoneHost({ now }) {
  const relays = [];
  const phone = createPhone({
    dataDir: dir,
    now: () => now,
    relayUrl: "ws://127.0.0.1:9",
    name: () => "Oracle computer",
    startBridge: async () => ({
      url: "http://127.0.0.1:9",
      lost: new Promise(() => {}),
      close: async () => {},
    }),
    startRelay: (options) => {
      relays.push(options);
      return { close: async () => {}, connectedKeys: () => [], syncHooks() {} };
    },
    startLan: async () => ({
      port: 0,
      close: async () => {},
      connectedKeys: () => [],
    }),
    addresses: () => [],
  });
  return { phone, relays };
}

async function until(check) {
  for (let i = 0; i < 2000; i++) {
    const value = check();
    if (value) return value;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("timed out waiting");
}

// A phone dialing the host's channels exactly as relay-host and lan-host feed them.
async function dial(relay, { phoneSecret, hostKey, token, name }) {
  const phone = nacl.box.keyPair.fromSecretKey(Buffer.from(phoneSecret, "hex"));
  const crypto = await import("@milagre/shared/relay-crypto");
  const channels = createPhoneChannels({
    identity: relay.identity,
    phones: relay.phones,
    token: relay.token,
    bridgeUrl: relay.bridgeUrl,
    canPair: relay.canPair,
    WebSocket: undefined,
    fetch: async () => {
      throw new Error("no bridge");
    },
    random,
    helloMs: 15_000,
    awaitAllow: async () => "allowed",
  });
  const out = [];
  const session = {
    conns: new Map(),
    send: (bytes) => out.push(bytes),
    queued: () => 0,
  };
  const hello = crypto.phoneHello({
    phone,
    host: crypto.fromB64url(hostKey),
    token,
    random,
    name,
  });
  channels.onFrame(session, frame(OPEN, 1n));
  channels.onFrame(session, frame(DATA, 1n, hello.message));
  const reply = await until(() => out.find((bytes) => bytes[0] === DATA || bytes[0] === 3));
  const payload = reply.subarray(9);
  if (reply[0] !== DATA || payload[0] !== 2) {
    channels.dropConn(session, 1n, false);
    return {
      accepted: false,
      refusal: payload.length ? JSON.parse(Buffer.from(payload.subarray(1)).toString()) : null,
    };
  }
  const channel = crypto.phoneFinish({
    phone,
    host: crypto.fromB64url(hostKey),
    ephemeral: hello.ephemeral,
    reply: payload,
  });
  const sealed = channel.seal({ t: "ping" });
  channels.onFrame(session, frame(DATA, 1n, sealed));
  const open = session.conns.get(1n)?.state === "open";
  channels.dropConn(session, 1n, false);
  return { accepted: true, open, sealed: sealed[0] === 3 };
}

const identityOut = (identity) => ({
  hostId: identity.hostId,
  boxPublic: Buffer.from(identity.box.publicKey).toString("base64url"),
  signPublic: Buffer.from(identity.sign.publicKey).toString("base64url"),
});

const commands = {
  // Turn phone access on through phone.cjs and pair a new phone through phone-channels.
  async pair([phoneSecret, now, name]) {
    const { phone, relays } = await phoneHost({ now: Number(now) });
    await phone.setEnabled(true);
    await phone.settled();
    assert.equal(phone.status().state, "on");
    const relay = relays.at(-1);
    const key = Buffer.from(relay.identity.box.publicKey).toString("base64url");
    const added = [];
    const phones = relay.phones;
    relay.phones = {
      ...phones,
      add: async (id, info) => (await phones.add(id, info), added.push(id)),
    };
    const result = await dial(relay, {
      phoneSecret,
      hostKey: key,
      token: relay.token,
      name,
    });
    await phone.close();
    return {
      ...identityOut(relay.identity),
      token: relay.token,
      ...result,
      added,
    };
  },
  // Start phone access from the saved files, window closed, and dial with what the phone kept.
  async accept([phoneSecret, hostKey, token, now, name]) {
    const { phone, relays } = await phoneHost({ now: Number(now) });
    await phone.start();
    await phone.settled();
    assert.equal(phone.status().state, "on");
    const relay = relays.at(-1);
    const added = [];
    let seen = null;
    const phones = relay.phones;
    relay.phones = {
      ...phones,
      add: async (id, info) => (await phones.add(id, info), added.push(id)),
      seen: (id, info) => (seen = phones.seen(id, info)),
    };
    const result = await dial(relay, { phoneSecret, hostKey, token, name });
    await seen;
    await phone.close();
    return {
      ...identityOut(relay.identity),
      ...result,
      added,
      devices: read("devices.json"),
    };
  },
  async devices([ops]) {
    let time = 0;
    const store = createDevices(dir, { now: () => time });
    const steps = [];
    for (const step of JSON.parse(ops)) {
      time = step.now ?? time;
      let result = null,
        error = false;
      try {
        if (step.op === "put") {
          fs.rmSync(path.join(dir, step.file), { force: true });
          if (step.link) fs.symlinkSync(step.link, path.join(dir, step.file));
          else {
            fs.writeFileSync(path.join(dir, step.file), step.text);
            fs.chmodSync(path.join(dir, step.file), step.mode ?? 0o600);
          }
        } else if (step.op === "load") await store.load();
        else if (step.op === "add")
          await store.add(step.key, {
            kind: step.kind,
            name: step.name ?? null,
          });
        else if (step.op === "seen") await store.seen(step.key, { name: step.name ?? null });
        else if (step.op === "take") result = await store.takeNotices();
        else if (step.op === "confirm") result = await store.confirmNotices(step.claim);
        else if (step.op === "release") store.releaseNotices(step.claim);
        else if (step.op === "acknowledge") result = await store.acknowledge(step.keys);
        else if (step.op === "remove") result = await store.remove(step.key);
        else if (step.op === "clear") await store.clear();
        else throw new Error(`unknown op ${step.op}`);
      } catch (failure) {
        if (step.op === "put") throw failure;
        error = true;
      }
      const keys = step.keys ?? [];
      steps.push({
        result,
        error,
        list: store.list(),
        removedAt: Object.fromEntries(keys.map((key) => [key, store.removedAt(key)])),
        devices: read("devices.json"),
        legacy: read("relay-phones.json"),
      });
    }
    return steps;
  },
  async identity() {
    try {
      const identity = await identityStore.readIdentity(dir);
      const copy = path.join(dir, "rewritten.json");
      const encode = (pair) => ({
        publicKey: Buffer.from(pair.publicKey).toString("base64url"),
        secretKey: Buffer.from(pair.secretKey).toString("base64url"),
      });
      await identityStore.writePrivate(copy, {
        sign: encode(identity.sign),
        box: encode(identity.box),
      });
      const rewritten = fs.readFileSync(copy, "utf8");
      fs.rmSync(copy);
      return {
        ok: true,
        ...identityOut(identity),
        rewritten,
        file: read("relay-identity.json"),
      };
    } catch {
      return { ok: false, file: read("relay-identity.json") };
    }
  },
  async rotate([options]) {
    const identity = await identityStore.rotateIdentity(dir, JSON.parse(options));
    return {
      hostId: identity.hostId,
      retired: read("relay-retired.json"),
      draining: read("relay-draining.json"),
    };
  },
  async held([now]) {
    const list = (entries) =>
      entries.map((entry) => ({
        hostId: entry.hostId,
        until: entry.until,
        secret: Buffer.from(entry.sign.secretKey).toString("base64url"),
      }));
    return {
      retired: list(await identityStore.readRetired(dir, Number(now))),
      draining: list(await identityStore.readDraining(dir, Number(now))),
    };
  },
  async "drop-draining"([hostId]) {
    await identityStore.dropDraining(dir, hostId);
    return { draining: read("relay-draining.json") };
  },
  // phone.cjs `load` as seen through status() and the token handed to the relay host.
  async mobile() {
    const { phone, relays } = await phoneHost({ now: 1 });
    await phone.start();
    await phone.settled();
    const status = phone.status();
    await phone.close();
    return {
      enabled: status.enabled,
      lan: status.lan.enabled,
      token: relays.at(-1)?.token ?? null,
    };
  },
  // phone.cjs `save`, through setLan flipping the switch and back.
  async "mobile-rewrite"() {
    const { phone } = await phoneHost({ now: 1 });
    const lan = phone.status().lan?.enabled;
    await phone.setLan(false);
    await phone.setLan(true);
    await phone.close();
    return { before: lan ?? null, mobile: read("mobile.json") };
  },
};

commands[command](args).then(
  (value) => process.stdout.write(`${JSON.stringify(value)}\n`, () => process.exit(0)),
  (failure) => {
    console.error(failure);
    process.exit(1);
  },
);
