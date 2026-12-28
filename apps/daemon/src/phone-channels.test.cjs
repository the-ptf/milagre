const { test } = require("node:test");
const assert = require("node:assert/strict");
const { inflateRawSync } = require("node:zlib");
const { b64url, boxKeyPair, phoneHello, phoneFinish, phonePairingCode } = require("@milagre/shared/relay-crypto");
const { createFrameWriter } = require("@milagre/shared/peer-frames");
const { createPhoneChannels, frame, OPEN, DATA, CLOSE } = require("./phone-channels.cjs");
const { random, TOKEN, sleep, until, fakePeerDaemon } = require("./relay-test-kit.cjs");
const { createTransportDiagnostics } = require("./relay-host.cjs");

const connOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(1);
const answerOk = async () => new Response('{"v":1,"result":"ok"}', { status: 200 });
const nonZero = (counts) => Object.entries(counts).filter(([, n]) => n);
const timeouts = () => process.getActiveResourcesInfo().filter((name) => name === "Timeout").length;
const decoder = new TextDecoder();

/** A bridge live socket that only records what the channel does with it. */
function liveSockets() {
  const made = [];
  class Live {
    static OPEN = 1;
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.closed = null;
      this.handlers = new Map();
      made.push(this);
    }
    on(name, handler) {
      this.handlers.set(name, [...(this.handlers.get(name) ?? []), handler]);
      return this;
    }
    emit(name, ...args) {
      for (const handler of this.handlers.get(name) ?? []) handler(...args);
    }
    send() {}
    close(code) {
      this.closed = code;
      this.readyState = 3;
    }
  }
  return { made, Live };
}

/**
 * createPhoneChannels on a fake carrier: `sent` keeps every frame the channels hand the carrier, `store` the paired
 * devices (key -> kind). The bridge never answers unless `fetch` says otherwise.
 */
function harness({
  awaitAllow = async () => "allowed",
  openPeer,
  add,
  seen,
  fetch,
  diagnostics,
  helloMs = 60_000,
  pendingRepeatMs = 60_000,
  idleMs,
  queueWaitMs = 60_000,
} = {}) {
  const host = { box: boxKeyPair(random) };
  const store = new Map();
  const phones = {
    isKnown: (key) => store.has(key),
    kindOf: (key) => store.get(key) ?? null,
    add: add ?? (async (key, { kind }) => void store.set(key, kind)),
    seen: seen ?? (() => {}),
  };
  const lives = liveSockets();
  const channels = createPhoneChannels({
    identity: host,
    phones,
    token: TOKEN,
    bridgeUrl: "http://127.0.0.1:9",
    canPair: () => true,
    WebSocket: lives.Live,
    fetch: fetch ?? (() => new Promise(() => {})),
    random,
    helloMs,
    openPeer,
    awaitAllow,
    pendingRepeatMs,
    idleMs,
    queueWaitMs,
    diagnostics,
  });
  const sent = [];
  const session = { conns: new Map(), send: (bytes) => sent.push(bytes), queued: () => 0 };
  const h = {
    host,
    channels,
    session,
    sent,
    store,
    lives: lives.made,
    open: (conn) => channels.onFrame(session, frame(OPEN, conn)),
    data: (conn, payload) => channels.onFrame(session, frame(DATA, conn, payload)),
    close: (conn) => channels.onFrame(session, frame(CLOSE, conn)),
    /** Frames of `type` sent for `conn`, from index `from` on. */
    framesFor: (type, conn, from = 0) => sent.slice(from).filter((bytes) => bytes[0] === type && connOf(bytes) === conn),
    /** A device whose hello says `kind` ("phone" or "desktop"); `known` stores it first as the matching kind. */
    device({ kind = "phone", known = false, name = "dev", caps } = {}) {
      const key = boxKeyPair(random);
      if (known) store.set(b64url(key.publicKey), kind === "desktop" ? "computer" : "phone");
      const device = {
        key,
        channel: null,
        hello(conn) {
          const { message, ephemeral } = phoneHello({ phone: key, host: host.box.publicKey, token: TOKEN, random, name, kind, caps });
          const from = sent.length;
          h.data(conn, message);
          device.finish = () => {
            const reply = h.framesFor(DATA, conn, from).find((bytes) => bytes[9] !== 0x05);
            device.channel = phoneFinish({ ephemeral, phone: key, host: host.box.publicKey, reply: reply.subarray(9) });
            return device.channel;
          };
        },
        send(conn, message) {
          h.data(conn, device.channel.seal(message));
        },
      };
      return device;
    },
  };
  return h;
}

function responseParts(phone, frames) {
  const parts = [];
  for (const frame of frames) {
    const plain = phone.channel.openRaw(frame.subarray(9));
    if (plain[0] === 0x01) {
      const headerLength = new DataView(plain.buffer, plain.byteOffset, plain.byteLength).getUint32(1);
      parts.push({ ...JSON.parse(decoder.decode(plain.subarray(5, 5 + headerLength))), bytes: plain.subarray(5 + headerLength) });
    } else {
      const message = JSON.parse(decoder.decode(plain));
      parts.push(...(message.t === "batch" ? message.items : [message]));
    }
  }
  return parts;
}

async function exchange({ caps, body, contentType }) {
  const h = harness({ fetch: async () => new Response(body, { status: 200, headers: { "content-type": contentType } }) });
  const conn = 77n;
  const phone = h.device({ known: true, caps });
  h.open(conn);
  phone.hello(conn);
  phone.finish();
  const from = h.sent.length;
  phone.send(conn, { t: "req", id: 1, method: "GET", path: "/rpc", headers: {}, chunk: "", more: false });
  await until(() => h.framesFor(DATA, conn, from).length > 0, "the response");
  const parts = responseParts(phone, h.framesFor(DATA, conn, from));
  h.close(conn);
  return parts;
}

test("a duplicate OPEN for a connection still in its hello frees the old hello timer", () => {
  const h = harness();
  const before = timeouts();
  h.open(5n);
  assert.equal(timeouts(), before + 1);
  h.open(5n);
  assert.equal(timeouts(), before + 1, "the superseded record's hello timer is cleared");
  assert.equal(h.framesFor(CLOSE, 5n).length, 0, "the conn now belongs to the new record: no CLOSE for it");
  h.close(5n);
  assert.equal(timeouts(), before);
});

test("a duplicate OPEN while a computer waits for Allow aborts the old request and stops its notices", async (t) => {
  const held = [];
  const awaitAllow = (request) =>
    new Promise((resolve) => {
      held.push({ signal: request.signal, resolve });
      request.signal.addEventListener("abort", () => resolve("dropped"));
      request.waiting();
    });
  // Settles whatever is still held, so a leaked notice interval cannot outlive the test.
  t.after(() => {
    for (const request of held) request.resolve("denied");
  });
  const h = harness({ awaitAllow, openPeer: fakePeerDaemon().openPeer, pendingRepeatMs: 10 });
  h.open(6n);
  h.device({ kind: "desktop" }).hello(6n);
  await until(() => h.framesFor(DATA, 6n).length >= 2, "the first record's notices");
  const old = h.session.conns.get(6n);
  h.open(6n);
  const from = h.sent.length;
  assert.equal(held[0].signal.aborted, true, "the superseded request is told to stop");
  await sleep(80);
  assert.equal(h.framesFor(DATA, 6n, from).length, 0, "no more pending notices for the superseded record");
  assert.notEqual(h.session.conns.get(6n), old);
  assert.equal(h.framesFor(CLOSE, 6n).length, 0);
  h.close(6n);
});

test("a superseded record's failed save cannot close the record that replaced it", async () => {
  let fail;
  const add = () =>
    new Promise((_resolve, reject) => {
      fail = () => reject(new Error("disk full"));
    });
  const h = harness({ add });
  h.open(7n);
  h.device({ kind: "phone" }).hello(7n); // a first pairing: waits on add
  await until(() => typeof fail === "function", "the save to start");
  h.open(7n);
  const replacement = h.session.conns.get(7n);
  fail();
  await sleep(10);
  assert.equal(h.session.conns.get(7n), replacement, "the new record still holds the conn");
  assert.equal(h.framesFor(CLOSE, 7n).length, 0, "no CLOSE went out for the new record's conn");
  h.close(7n);
});

test("a duplicate OPEN for an open phone closes the old live sockets and drops its queued requests", async () => {
  const h = harness({ queueWaitMs: 40 });
  const phone = h.device({ kind: "phone", known: true });
  h.open(9n);
  phone.hello(9n);
  phone.finish();
  phone.send(9n, { t: "live-open", id: 1, path: "/live" });
  for (let id = 1; id <= 17; id++) phone.send(9n, { t: "req", id, method: "GET", path: "/rpc", headers: {}, chunk: "", more: false });
  const old = h.session.conns.get(9n);
  assert.equal(old.state, "open");
  assert.equal(h.lives.length, 1);
  assert.equal(old.queue.length, 1, "16 in flight, one waiting");
  h.open(9n);
  assert.equal(h.lives[0].closed, 1001, "the old live socket is closed");
  assert.equal(old.queue.length, 0, "the old queue is dropped with its expiry timers");
  const from = h.sent.length;
  h.lives[0].emit("message", "late");
  h.lives[0].emit("close", 1000);
  await sleep(80);
  assert.equal(h.framesFor(DATA, 9n, from).length, 0, "nothing from the old record reaches the new one's conn");
  assert.equal(h.framesFor(CLOSE, 9n).length, 0);
  h.close(9n);
});

test("a duplicate OPEN for an open computer closes its daemon connection, whose late end cannot close the new channel", () => {
  const daemon = fakePeerDaemon();
  const h = harness({ openPeer: daemon.openPeer });
  const desktop = h.device({ kind: "desktop", known: true });
  h.open(11n);
  desktop.hello(11n);
  desktop.finish();
  assert.equal(daemon.connections.length, 1);
  h.open(11n);
  assert.equal(daemon.connections[0].closed, true, "the superseded daemon connection is closed");
  const again = h.device({ kind: "desktop", known: true });
  again.hello(11n);
  again.finish();
  const replacement = h.session.conns.get(11n);
  assert.equal(replacement.state, "open");
  // The old daemon connection ends late, as a connection that noticed its carrier went away does.
  daemon.connections[0].carrier.end();
  assert.equal(h.session.conns.get(11n), replacement, "the new channel stands");
  assert.equal(daemon.connections[1].closed, false);
  assert.equal(h.framesFor(CLOSE, 11n).length, 0);
  h.close(11n);
});

test("once a connection is dropped, nothing it started keeps sending for its conn", async () => {
  const answers = [];
  const fetch = () => new Promise((resolve) => answers.push(resolve));
  const h = harness({ fetch, queueWaitMs: 30 });
  const phone = h.device({ kind: "phone", known: true });
  h.open(13n);
  phone.hello(13n);
  phone.finish();
  phone.send(13n, { t: "live-open", id: 1, path: "/live" });
  for (let id = 1; id <= 17; id++) phone.send(13n, { t: "req", id, method: "GET", path: "/rpc", headers: {}, chunk: "", more: false });
  h.close(13n); // the relay says the phone is gone
  const from = h.sent.length;
  assert.equal(h.lives[0].closed, 1001);
  h.lives[0].emit("message", "late");
  for (const answer of answers) answer(new Response("{}", { status: 200 }));
  await sleep(80);
  assert.equal(h.framesFor(DATA, 13n, from).length, 0, "no response, live message or 429 after the drop");
  assert.equal(h.framesFor(CLOSE, 13n).length, 0, "a drop the relay asked for is not echoed back");
  assert.equal(h.session.conns.size, 0);
});

test("diagnostics count a scripted sequence by message type, mark and anomaly, with no ids or payloads", async (t) => {
  const diagnostics = createTransportDiagnostics();
  const held = [];
  const awaitAllow = (request) =>
    new Promise((resolve) => {
      held.push(resolve);
      request.signal.addEventListener("abort", () => resolve("dropped"));
      request.waiting();
    });
  t.after(() => {
    for (const resolve of held) resolve("denied");
  });
  const h = harness({ diagnostics: diagnostics.attach("phone"), fetch: answerOk, awaitAllow, openPeer: fakePeerDaemon().openPeer });
  const conn = 123456789012345n;
  const stray = 987654321098765n;
  const phone = h.device({ kind: "phone", known: true });
  h.open(conn);
  h.open(conn); // duplicateOpen
  h.data(stray, new Uint8Array([1, 2, 3])); // dataNoConn
  phone.hello(conn); // hello in, hello out
  phone.finish();
  phone.send(conn, { t: "ping" }); // ping in, pong out
  phone.send(conn, { t: "req", id: 1, method: "POST", path: "/rpc", headers: { authorization: `Bearer ${TOKEN}` }, chunk: "", more: false });
  await until(() => diagnostics.read().out.messages.res === 1, "the response");
  phone.send(conn, { t: "live-open", id: 2, path: "/live?token=hush" });
  h.lives[0].emit("message", "from the bridge"); // live out
  phone.send(conn, { t: "live", id: 2, data: "to the bridge" });
  phone.send(conn, { t: "live-close", id: 2 });
  phone.send(conn, { t: "mystery" }); // unknown in, and the channel drops
  // A computer waiting for Allow hears one notice; a frame it sends meanwhile drops it (dataNotOpen).
  h.open(21n);
  h.device({ kind: "desktop" }).hello(21n);
  h.data(21n, new Uint8Array([9]));
  // A hello that is not one is refused with an error mark.
  h.open(22n);
  h.data(22n, new Uint8Array([7, 7, 7]));
  // An open channel that cannot read a frame drops it (dataUndecryptable).
  const other = h.device({ kind: "phone", known: true });
  h.open(23n);
  other.hello(23n);
  other.finish();
  h.data(23n, new Uint8Array(40));
  const seen = diagnostics.read();
  assert.deepEqual(nonZero(seen.in.messages), [
    ["hello", 4],
    ["req", 1],
    ["live-open", 1],
    ["live", 1],
    ["live-close", 1],
    ["ping", 1],
    ["unknown", 1],
  ]);
  assert.deepEqual(nonZero(seen.out.messages), [
    ["hello", 2],
    ["res", 1],
    ["live", 1],
    ["pong", 1],
  ]);
  assert.deepEqual(seen.out.marks, { pending: 1, error: 1 });
  assert.deepEqual(seen.anomalies, { dataNoConn: 1, dataNotOpen: 1, dataUndecryptable: 1, duplicateOpen: 1 });
  // Frames and bytes are the relay socket's to count (relay-host.cjs), never the channels'.
  assert.equal(seen.in.frames + seen.out.frames + seen.in.bytes + seen.out.bytes, 0);
  const json = JSON.stringify(seen);
  for (const secret of [TOKEN, String(conn), String(stray), conn.toString(16), b64url(phone.key.publicKey), "hush", "/rpc", "/live", "mystery", "bridge"])
    assert.ok(!json.includes(secret), secret);

  diagnostics.reset();
  const fresh = diagnostics.read();
  assert.equal(nonZero(fresh.in.messages).length + nonZero(fresh.out.messages).length + nonZero(fresh.anomalies).length, 0);
  assert.deepEqual(fresh.out.marks, { pending: 0, error: 0 });
});

test("requests through the channel carry this process's sealed marker and the phone's key, and a phone can't send its own", async () => {
  const { SEALED_HEADER, SEALED_VALUE, PHONE_HEADER } = require("./sealed-channel.cjs");
  const forwarded = [];
  const h = harness({
    fetch: async (url, init) => {
      forwarded.push(init.headers);
      return answerOk();
    },
  });
  const conn = 314159265358979n;
  const phone = h.device({ kind: "phone", known: true });
  h.open(conn);
  phone.hello(conn);
  phone.finish();
  phone.send(conn, {
    t: "req",
    id: 1,
    method: "POST",
    path: "/rpc",
    headers: { [SEALED_HEADER]: "forged", [PHONE_HEADER]: "another-phone" },
    chunk: "",
    more: false,
  });
  await until(() => forwarded.length === 1, "the forwarded request");
  assert.equal(forwarded[0][SEALED_HEADER], SEALED_VALUE);
  assert.equal(forwarded[0][PHONE_HEADER], b64url(phone.key.publicKey));
});

test("the accept says the computer takes binary requests and raw attachment parts, and binary request parts reach the bridge whole", async () => {
  const { encodeBinary, splitBodyBytes } = require("@milagre/shared/relay-rpc");
  const forwarded = [];
  const h = harness({
    fetch: async (url, init) => {
      forwarded.push({ url, type: init.headers["content-type"], body: Buffer.from(init.body) });
      return answerOk();
    },
  });
  const conn = 99n;
  const phone = h.device({ known: true, caps: ["bin"] });
  h.open(conn);
  phone.hello(conn);
  assert.deepEqual(phone.finish().caps, ["bin", "raw-parts"]);
  const body = new Uint8Array(Array.from({ length: 600_000 }, (_, i) => i % 256));
  const parts = splitBodyBytes(body);
  parts.forEach((bytes, index) =>
    h.data(
      conn,
      phone.channel.sealEncoded(
        encodeBinary(
          { t: "req", id: 4, method: "POST", path: "/attachments", headers: { "content-type": "application/octet-stream" }, more: index < parts.length - 1 },
          bytes,
        ),
      ),
    ),
  );
  await until(() => forwarded.length === 1, "the forwarded upload");
  assert.equal(forwarded[0].url, "http://127.0.0.1:9/attachments");
  assert.equal(forwarded[0].type, "application/octet-stream");
  assert.deepEqual(new Uint8Array(forwarded[0].body), body);
});

test("deflate and bin capabilities send a large JSON reply as raw deflated binary", async () => {
  const body = Buffer.from(JSON.stringify({ v: 1, result: "x".repeat(4096) }));
  const parts = await exchange({ caps: ["batch", "deflate", "bin", "zframe"], body, contentType: "application/json" });
  assert.ok(parts.length > 0);
  for (const part of parts) {
    assert.equal(part.t, "res");
    assert.equal(part.chunk, undefined);
    assert.ok(part.bytes instanceof Uint8Array);
    assert.equal(part.z, 1);
  }
  assert.deepEqual(inflateRawSync(Buffer.concat(parts.map((part) => part.bytes))), body);
});

test("an image reply uses binary parts without deflate", async () => {
  const body = Buffer.alloc(2048, 7);
  const parts = await exchange({ caps: ["batch", "deflate", "bin"], body, contentType: "image/png" });
  assert.equal(parts.length, 1);
  assert.equal(parts[0].chunk, undefined);
  assert.equal(parts[0].z, undefined);
  assert.deepEqual(Buffer.from(parts[0].bytes), body);
});

test("a phone with a native cipher gets a large body sealed apart from the channel, in order with it", async () => {
  const { GCM_CAP, SEALED_PART, readSealedPart } = require("@milagre/shared/relay-rpc");
  const { createDecipheriv } = require("node:crypto");
  const body = Buffer.from(Array.from({ length: 700_000 }, (_, i) => (i * 7) % 251));
  const h = harness({ fetch: async () => new Response(body, { status: 200, headers: { "content-type": "image/png" } }) });
  const conn = 78n;
  const phone = h.device({ known: true, caps: ["batch", "deflate", "bin", GCM_CAP] });
  h.open(conn);
  phone.hello(conn);
  phone.finish();
  const from = h.sent.length;
  phone.send(conn, { t: "req", id: 9, method: "GET", path: "/media", headers: {}, chunk: "", more: false });
  await until(() => h.framesFor(DATA, conn, from).length === 4, "the header and three parts");
  phone.send(conn, { t: "ping" });
  await until(() => h.framesFor(DATA, conn, from).length === 5, "the pong");
  const frames = h.framesFor(DATA, conn, from).map((bytes) => bytes.subarray(9));
  const parts = frames.filter((bytes) => bytes[0] === SEALED_PART).map(readSealedPart);
  const [header, pong] = responseParts(
    phone,
    h.framesFor(DATA, conn, from).filter((bytes) => bytes[9] !== SEALED_PART),
  );
  assert.deepEqual(pong, { t: "pong" });
  assert.equal(header.status, 200);
  assert.equal(header.bytes, undefined);
  assert.ok(parts.every((part) => part.id === 9 && part.bytes.length <= 256 * 1024));
  const sealed = Buffer.concat(parts.map((part) => part.bytes));
  assert.equal(sealed.length, header.sealed.size);
  assert.equal(sealed.includes(body.subarray(0, 64)), false, "the relay sees no plain body");
  const open = createDecipheriv("aes-256-gcm", Buffer.from(header.sealed.key, "base64url"), sealed.subarray(0, 12));
  open.setAuthTag(sealed.subarray(-16));
  assert.deepEqual(Buffer.concat([open.update(sealed.subarray(12, -16)), open.final()]), body);
  h.close(conn);
});

test("a small body stays on the channel for a phone with a native cipher", async () => {
  const { GCM_CAP } = require("@milagre/shared/relay-rpc");
  const body = Buffer.alloc(2048, 7);
  const parts = await exchange({ caps: ["bin", GCM_CAP], body, contentType: "image/png" });
  assert.equal(parts.length, 1);
  assert.equal(parts[0].sealed, undefined);
  assert.deepEqual(Buffer.from(parts[0].bytes), body);
});

test("batch without the new capabilities keeps base64 JSON parts unchanged", async () => {
  const body = Buffer.from(JSON.stringify({ v: 1, result: "x".repeat(4096) }));
  const parts = await exchange({ caps: ["batch"], body, contentType: "application/json" });
  assert.equal(parts.length, 1);
  assert.equal(typeof parts[0].chunk, "string");
  assert.equal(parts[0].bytes, undefined);
  assert.equal(parts[0].z, undefined);
  assert.deepEqual(Buffer.from(parts[0].chunk, "base64"), body);
});

test("a small JSON reply is binary but not deflated", async () => {
  const body = Buffer.from(JSON.stringify({ v: 1, result: "small" }));
  const parts = await exchange({ caps: ["batch", "deflate", "bin"], body, contentType: "application/json" });
  assert.equal(parts.length, 1);
  assert.equal(parts[0].chunk, undefined);
  assert.equal(parts[0].z, undefined);
  assert.deepEqual(Buffer.from(parts[0].bytes), body);
});

test("deflate without bin keeps base64 JSON parts and marks every part", async () => {
  const body = Buffer.from(JSON.stringify({ v: 1, result: "x".repeat(4096) }));
  const parts = await exchange({ caps: ["batch", "deflate"], body, contentType: "application/json" });
  assert.equal(parts.length, 1);
  assert.equal(typeof parts[0].chunk, "string");
  assert.equal(parts[0].z, 1);
  assert.deepEqual(inflateRawSync(Buffer.from(parts[0].chunk, "base64")), body);
});

test("computer zframe payloads deflate at 1 KiB and stay ordered, while legacy bytes are unchanged", async () => {
  for (const caps of [["batch"], ["batch", "zframe"]]) {
    const daemon = fakePeerDaemon();
    const h = harness({ openPeer: daemon.openPeer });
    const conn = 88n;
    const desktop = h.device({ kind: "desktop", known: true, caps });
    h.open(conn);
    desktop.hello(conn);
    desktop.finish();
    const writer = createFrameWriter("evt");
    const jsons = [
      JSON.stringify({ v: 1, event: { channel: "big", payload: "x".repeat(4096), seq: 1 } }),
      JSON.stringify({ v: 1, event: { channel: "small", payload: "a", seq: 2 } }),
      JSON.stringify({ v: 1, event: { channel: "big", payload: "y".repeat(2048), seq: 3 } }),
      JSON.stringify({ v: 1, event: { channel: "small", payload: "b", seq: 4 } }),
    ];
    const expected = jsons.map((json) => writer.write(json)[0]);
    const from = h.sent.length;
    for (const [index, json] of jsons.entries()) {
      daemon.connections[0].carrier.send(null, json);
      await until(() => h.framesFor(DATA, conn, from).length === index + 1, `computer frame ${index + 1}`);
    }
    const frames = h.framesFor(DATA, conn, from);
    const plains = frames.map((bytes) => desktop.channel.openRaw(bytes.subarray(9)));
    for (const [index, plain] of plains.entries()) {
      if (caps.includes("zframe") && expected[index].length >= 1024) {
        assert.equal(plain[0], 0x02);
        assert.deepEqual(inflateRawSync(plain.subarray(1)), expected[index]);
      } else {
        assert.notEqual(plain[0], 0x02);
        assert.deepEqual(Buffer.from(plain), expected[index]);
      }
    }
    h.close(conn);
  }
});

test("computer bytes waiting for deflate count toward the peer budget", async () => {
  const daemon = fakePeerDaemon();
  const h = harness({ openPeer: daemon.openPeer });
  const conn = 89n;
  const first = JSON.stringify({ v: 1, event: { channel: "big", payload: "x".repeat(520 * 1024), seq: 1 } });
  const firstText = createFrameWriter("evt").write(first)[0];
  h.session.peerBudget = firstText.length + 500;
  const desktop = h.device({ kind: "desktop", known: true, caps: ["batch", "zframe"] });
  h.open(conn);
  desktop.hello(conn);
  desktop.finish();
  const record = h.session.conns.get(conn);
  const from = h.sent.length;
  assert.equal(daemon.connections[0].carrier.send(null, first), true);
  assert.equal(record.sendingBytes, firstText.length);
  const second = JSON.stringify({ v: 1, event: { channel: "small", payload: "y".repeat(1000), seq: 2 } });
  assert.equal(daemon.connections[0].carrier.send(null, second), false);
  assert.equal(h.session.conns.has(conn), false);
  await record.sending;
  assert.equal(h.framesFor(DATA, conn, from).length, 0);
});

test("a computer waiting for Allow is held with its kind and the code its own screen derives", async (t) => {
  const held = [];
  const awaitAllow = (request) =>
    new Promise((resolve) => {
      held.push({ ...request, resolve });
      request.waiting();
    });
  t.after(() => {
    for (const request of held) request.resolve("denied");
  });
  const h = harness({ awaitAllow, openPeer: fakePeerDaemon().openPeer });
  const desktop = h.device({ kind: "desktop" });
  h.open(8n);
  desktop.hello(8n);
  await until(() => held.length === 1, "the request");
  assert.equal(held[0].kind, "computer");
  assert.equal(held[0].code, phonePairingCode({ phone: desktop.key, host: h.host.box.publicKey }));
  held[0].resolve("expired");
  await until(() => h.framesFor(CLOSE, 8n).length === 1, "the refusal");
  const refusal = h.framesFor(DATA, 8n).find((bytes) => bytes[9] === 0x04);
  assert.deepEqual(JSON.parse(decoder.decode(refusal.subarray(10))), { t: "error", code: "unknown-phone", reason: "expired" });
});

test("a new phone is held for Allow like a computer and saved only once allowed, while a known phone opens at once", async (t) => {
  const held = [];
  const awaitAllow = (request) =>
    new Promise((resolve) => {
      held.push({ ...request, resolve });
      request.waiting();
    });
  t.after(() => {
    for (const request of held) request.resolve("denied");
  });
  const h = harness({ awaitAllow });
  const known = h.device({ known: true });
  h.open(11n);
  known.hello(11n);
  assert.ok(known.finish());
  assert.equal(held.length, 0, "a phone paired before is not asked again");
  const fresh = h.device();
  h.open(12n);
  fresh.hello(12n);
  await until(() => held.length === 1, "the request");
  assert.equal(held[0].kind, "phone");
  assert.equal(held[0].code, phonePairingCode({ phone: fresh.key, host: h.host.box.publicKey }));
  assert.ok(
    h.framesFor(DATA, 12n).some((bytes) => bytes[9] === 0x05),
    "the phone hears that it is held",
  );
  assert.equal(h.store.has(b64url(fresh.key.publicKey)), false, "nothing is saved while it waits");
  held[0].resolve("allowed");
  await until(() => h.framesFor(DATA, 12n).some((bytes) => bytes[9] !== 0x05), "the accept");
  assert.equal(h.store.get(b64url(fresh.key.publicKey)), "phone");
  assert.ok(fresh.finish());
  const turnedAway = h.device();
  h.open(13n);
  turnedAway.hello(13n);
  await until(() => held.length === 2, "the second request");
  held[1].resolve("denied");
  await until(() => h.framesFor(CLOSE, 13n).length === 1, "the refusal");
  assert.equal(h.store.has(b64url(turnedAway.key.publicKey)), false);
  h.close(11n);
  h.close(12n);
});

test("a phone allowed after it hung up is saved, so its next hello opens at once", async () => {
  let allow;
  const awaitAllow = (request) =>
    new Promise((resolve) => {
      allow = () => resolve("allowed");
      request.waiting();
    });
  const h = harness({ awaitAllow });
  const phone = h.device();
  h.open(14n);
  phone.hello(14n);
  h.close(14n);
  const from = h.sent.length;
  allow();
  await until(() => h.store.has(b64url(phone.key.publicKey)), "the phone to be saved");
  await sleep(10);
  assert.equal(h.sent.length, from, "nothing is sent to the connection that ended");
  h.open(15n);
  phone.hello(15n);
  assert.ok(phone.finish());
  h.close(15n);
});

test("a known phone's hello alone could be a replay: it is neither seen nor connected until one of its frames opens", async () => {
  const seen = [];
  const h = harness({ seen: (key, info) => void seen.push([key, info.name]) });
  const phone = h.device({ known: true, name: "Pocket" });
  h.open(9n);
  phone.hello(9n);
  phone.finish();
  await sleep(10);
  assert.deepEqual(seen, []);
  assert.deepEqual(h.channels.keysOf(h.session), []);
  phone.send(9n, { t: "ping" });
  assert.deepEqual(seen, [[b64url(phone.key.publicKey), "Pocket"]]);
  assert.deepEqual(h.channels.keysOf(h.session), [b64url(phone.key.publicKey)]);
  h.close(9n);
});

test("an open channel that hears nothing from its device for idleMs is closed", async () => {
  const h = harness({ idleMs: 40 });
  const phone = h.device({ known: true });
  h.open(10n);
  phone.hello(10n);
  phone.finish();
  await sleep(25);
  phone.send(10n, { t: "ping" });
  await sleep(25);
  assert.equal(h.framesFor(CLOSE, 10n).length, 0, "a frame inside the window keeps it open");
  await until(() => h.framesFor(CLOSE, 10n).length === 1, "the idle channel closed");
  assert.equal(h.session.conns.has(10n), false);
});
