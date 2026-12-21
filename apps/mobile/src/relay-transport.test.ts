import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { boxKeyPair, hostAccept, hostPairingCode, b64url, RelayAuthError, type Channel } from "@milagre/shared/relay-crypto";
import { createAssembler, decodeFrame, sealedPart, splitBody, splitBodyBytes, type RelayMessage, type RelayResponsePart } from "@milagre/shared/relay-rpc";
import { deflateSync } from "fflate";
import { retryKind } from "@milagre/shared/send-retry";
import { closingWhenIdle, createRelayTransport, type RelaySocket, type RelayTimers } from "./relay-transport.ts";

const random = (n: number) => new Uint8Array(randomBytes(n));
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const TOKEN = "a".repeat(64);
const OLDER_CODE = "This phone was paired with an older code. Scan the new one in Settings → Phone & sharing.";
const RESET = "This computer was reset. Scan its new pairing code in Settings → Phone & sharing.";
const CLOSED_PAIRING = "Pairing is closed on your computer. Open Settings → Phone & sharing on it and scan the code again.";
const OFFLINE = "Your computer isn't reachable. Open Milagre on it and check Settings → Phone & sharing.";
const LOST = "Connection lost. Reconnect to your computer. Check the Chat before sending again.";
/** Everything queued as microtasks has run. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

// Timers that only run when the test says so, recording each wait.
function clock() {
  const queue: { fn: () => void; ms: number }[] = [];
  const timers: RelayTimers = {
    setTimeout: (fn, ms) => {
      const timer = { fn, ms };
      queue.push(timer);
      return timer;
    },
    clearTimeout: (timer) => {
      const index = queue.indexOf(timer as never);
      if (index !== -1) queue.splice(index, 1);
    },
  };
  const run = (ms: number) => {
    const index = queue.findIndex((timer) => timer.ms === ms);
    assert.ok(index !== -1, `No timer waiting ${ms}ms; waiting: ${queue.map((timer) => timer.ms).join(", ")}`);
    const [timer] = queue.splice(index, 1);
    assert.ok(timer !== undefined);
    timer.fn();
  };
  return { timers, run, queue };
}

type Answer =
  | {
      status?: number;
      headers?: Record<string, string>;
      body?: Uint8Array | string;
      binary?: boolean;
      deflate?: boolean;
      chunkSize?: number;
    }
  | "never";
type Seen = {
  method: string;
  path: string;
  headers: Record<string, string>;
  body: Uint8Array;
};
type Mode = "host" | "offline" | "bad-token" | "reset" | "unknown-phone" | "impostor" | "held";

/** A relay with a Mac behind it: each socket the phone opens gets its own hostAccept, as the daemon does per connection. */
function relay(answer: (seen: Seen) => Answer = () => ({ body: '{"v":1,"result":"pong"}' })) {
  const host = boxKeyPair(random);
  const sockets: FakeSocket[] = [];
  const seen: Seen[] = [];
  const sent: Uint8Array[] = [];
  const state = { mode: "host" as Mode, ping: 0, pongs: true, names: [] as (string | null)[], caps: [] as string[][], hostCaps: [] as string[] };
  class FakeSocket implements RelaySocket {
    binaryType = "blob";
    target = new EventTarget();
    addEventListener = this.target.addEventListener.bind(this.target) as RelaySocket["addEventListener"];
    emit(type: string, event = {}) {
      this.target.dispatchEvent(Object.assign(new Event(type), event));
    }
    open = true;
    closedByPhone?: number;
    channel?: Channel;
    held?: ReturnType<typeof hostAccept>;
    lives = new Map<number, string>();
    uploads = createAssembler();
    parts = new Map<number, { method: string; path: string; headers: Record<string, string> }>();
    constructor() {
      queueMicrotask(() => {
        if (state.mode === "offline") return this.drop(4404);
        this.emit("open");
      });
    }
    // Frames leaving the phone.
    send(data: Uint8Array) {
      assert.ok(this.open, "the phone wrote to a closed socket");
      assert.ok(data.length <= 1024 * 1024, "a frame over the relay's 1 MiB limit");
      const bytes = new Uint8Array(data);
      sent.push(bytes);
      queueMicrotask(() => this.receive(bytes));
    }
    close(code?: number) {
      if (!this.open) return;
      this.closedByPhone = code ?? 1005;
      this.drop(code ?? 1005);
    }
    /** The relay (or the network) ends the socket. */
    drop(code: number) {
      if (!this.open) return;
      this.open = false;
      queueMicrotask(() => this.emit("close", { code }));
    }
    toPhone(bytes: Uint8Array) {
      if (!this.open) return;
      const copy = bytes.slice().buffer; // React Native hands the app an ArrayBuffer
      queueMicrotask(() => this.emit("message", { data: copy }));
    }
    pending() {
      this.toPhone(new Uint8Array([0x05, ...encoder.encode('{"t":"pending"}')]));
    }
    allow() {
      this.channel = this.held!.channel;
      this.toPhone(this.held!.reply);
    }
    refuse(refusal: Record<string, string>) {
      this.toPhone(new Uint8Array([0x04, ...encoder.encode(JSON.stringify({ t: "error", ...refusal }))]));
      queueMicrotask(() => this.drop(1005));
    }
    say(message: RelayMessage) {
      this.toPhone(this.channel!.seal(message));
    }
    sayBinary(header: Omit<RelayResponsePart, "chunk" | "bytes">, bytes: Uint8Array) {
      const encoded = encoder.encode(JSON.stringify(header));
      const plain = new Uint8Array(5 + encoded.length + bytes.length);
      plain[0] = 0x01;
      new DataView(plain.buffer).setUint32(1, encoded.length);
      plain.set(encoded, 5);
      plain.set(bytes, 5 + encoded.length);
      this.toPhone(this.channel!.sealEncoded(plain));
    }
    receive(bytes: Uint8Array) {
      if (!this.channel) {
        if (state.mode === "bad-token" || state.mode === "unknown-phone" || state.mode === "reset") {
          // A reset Mac's old room answers what the daemon's retired host sends.
          const refusal = state.mode === "reset" ? { t: "error", code: "bad-token", reason: "reset" } : { t: "error", code: state.mode };
          this.toPhone(new Uint8Array([0x04, ...encoder.encode(JSON.stringify(refusal))]));
          return void queueMicrotask(() => this.drop(1005));
        }
        if (state.mode === "held") {
          this.held = hostAccept({ host, hello: bytes, isKnown: () => false, canPair: true, token: TOKEN, random, caps: state.hostCaps });
          return this.pending();
        }
        try {
          const accepted = hostAccept({ host, hello: bytes, isKnown: () => true, token: TOKEN, random, caps: state.hostCaps });
          state.names.push(accepted.name);
          state.caps.push(accepted.caps);
          this.channel = accepted.channel;
          // An impostor cannot read the hello, so the closest thing is a reply that was not sealed for this phone and host.
          if (state.mode === "impostor") {
            const last = accepted.reply.length - 1;
            const byte = accepted.reply[last];
            assert.ok(byte !== undefined);
            accepted.reply[last] = byte ^ 1;
          }
          this.toPhone(accepted.reply);
        } catch (error) {
          assert.ok(error instanceof RelayAuthError);
          this.drop(1005);
        }
        return;
      }
      const message = decodeFrame(this.channel.openRaw(bytes));
      if (message.t === "ping") {
        state.ping++;
        if (state.pongs) return this.say({ t: "pong" });
        return;
      }
      if (message.t === "live-open") {
        this.lives.set(message.id, message.path);
        return;
      }
      if (message.t === "live-close") {
        this.lives.delete(message.id);
        return;
      }
      if (message.t !== "req") return;
      if (!this.parts.has(message.id)) this.parts.set(message.id, { method: message.method, path: message.path, headers: message.headers });
      // The upload assembler is the response one with a different name: it concatenates chunks by id.
      const slice = message.bytes ? { bytes: message.bytes } : { chunk: message.chunk };
      const joined = this.uploads.add({ t: "res", id: message.id, status: 0, headers: {}, ...slice, more: message.more });
      if (!joined.done) return;
      const meta = this.parts.get(message.id)!;
      this.parts.delete(message.id);
      const request: Seen = { ...meta, body: joined.body };
      seen.push(request);
      const reply = answer(request);
      if (reply === "never") return;
      const body = typeof reply.body === "string" ? encoder.encode(reply.body) : (reply.body ?? new Uint8Array());
      const encoded = reply.deflate ? deflateSync(body) : body;
      if (reply.binary) {
        const chunks = splitBodyBytes(encoded, reply.chunkSize);
        chunks.forEach((bytes, index) =>
          this.sayBinary(
            {
              t: "res",
              id: message.id,
              status: reply.status ?? 200,
              headers: reply.headers ?? { "content-type": "application/json" },
              more: index < chunks.length - 1,
              ...(reply.deflate ? { z: 1 as const } : {}),
            },
            bytes,
          ),
        );
        return;
      }
      const chunks = splitBody(encoded);
      chunks.forEach((chunk, index) =>
        this.say({
          t: "res",
          id: message.id,
          status: reply.status ?? 200,
          headers: reply.headers ?? { "content-type": "application/json" },
          chunk,
          more: index < chunks.length - 1,
          ...(reply.deflate ? { z: 1 as const } : {}),
        }),
      );
    }
  }
  const create = (url: string) => {
    const socket = new FakeSocket();
    (socket as FakeSocket & { url?: string }).url = url;
    sockets.push(socket);
    return socket;
  };
  return { host, sockets, seen, sent, state, create };
}

function transportFor(fake: ReturnType<typeof relay>, extra: Partial<Parameters<typeof createRelayTransport>[0]> = {}) {
  const phone = boxKeyPair(random);
  const time = clock();
  const transport = createRelayTransport({
    relay: "wss://relay.milagre.cloud",
    hostId: "host-1",
    key: b64url(fake.host.publicKey),
    token: TOKEN,
    identity: phone,
    create: fake.create,
    random,
    timers: time.timers,
    jitter: () => 0.5,
    ...extra,
  });
  return { transport, phone, ...time };
}

const GET = (transport: ReturnType<typeof transportFor>["transport"], path = "/rpc/ping") => transport.request("GET", path, { Accept: "application/json" });

test("first pairing tries a reachable tailnet before opening the remote relay", async () => {
  const fake = relay();
  const opened: string[] = [];
  const { transport } = transportFor(fake, {
    direct: ["ws://192.168.1.20:8798", "ws://100.107.136.115:8798"],
    probe: async (endpoint) => endpoint.includes("100.107"),
    create: (url) => {
      opened.push(url);
      return fake.create(url);
    },
  });
  await transport.ready();
  assert.equal(opened.length, 1);
  assert.ok(opened[0]!.startsWith("ws://100.107.136.115:8798/"));
  assert.equal(decoder.decode((await GET(transport)).body), '{"v":1,"result":"pong"}');
  transport.close();
});

test("an unavailable direct handshake falls back before sending an application request", async () => {
  const fake = relay();
  const opened: string[] = [];
  const { transport } = transportFor(fake, {
    direct: ["ws://100.107.136.115:8798"],
    probe: async () => true,
    create: (url) => {
      opened.push(url);
      fake.state.mode = url.startsWith("ws:") ? "offline" : "host";
      return fake.create(url);
    },
  });
  await GET(transport);
  assert.equal(opened.length, 2);
  assert.ok(opened[1]!.startsWith("wss://relay.milagre.cloud/"));
  assert.equal(fake.seen.length, 1, "the application request is sent only once, after the handshake");
  transport.close();
});

test("closing while private routes are being probed cancels the pending connection", async () => {
  const fake = relay();
  let finish!: (answer: boolean) => void;
  const { transport } = transportFor(fake, {
    direct: ["ws://100.107.136.115:8798"],
    probe: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  const attempt = transport.ready();
  await settle();
  transport.close();
  finish(true);
  await assert.rejects(attempt, /cancelled/);
  assert.equal(fake.sockets.length, 0);
});

test("request round trip over the relay", async () => {
  const fake = relay();
  const { transport } = transportFor(fake);
  const response = await GET(transport);
  assert.equal(response.status, 200);
  assert.equal(decoder.decode(response.body), '{"v":1,"result":"pong"}');
  assert.deepEqual(response.headers, { "content-type": "application/json" });
  assert.equal(fake.sockets.length, 1);
  assert.equal((fake.sockets[0] as unknown as { url: string }).url, "wss://relay.milagre.cloud/v1/phone?id=host-1");
  assert.ok(fake.sockets[0] !== undefined);
  assert.equal(fake.sockets[0].binaryType, "arraybuffer");
  assert.deepEqual(
    fake.seen.map((request) => [request.method, request.path, request.headers, request.body.length]),
    [["GET", "/rpc/ping", { Accept: "application/json" }, 0]],
  );
  transport.close();
});

test("resume keeps a socket that answers the liveness ping", async () => {
  const fake = relay();
  const { transport } = transportFor(fake);
  await GET(transport);
  const pings = fake.state.ping;
  await transport.resume();
  assert.equal(fake.state.ping, pings + 1);
  assert.equal(fake.sockets.length, 1, "a healthy socket is not replaced");
  assert.ok(fake.sockets[0] !== undefined);
  assert.equal(fake.sockets[0].open, true);
  transport.close();
});

test("alive asks the open socket for a pong and never dials or drops one", async () => {
  const fake = relay();
  const { transport, run } = transportFor(fake);
  assert.equal(await transport.alive(), false, "no socket yet: nothing to ask, and nothing is dialed");
  assert.equal(fake.sockets.length, 0);
  await GET(transport);
  assert.equal(await transport.alive(), true);
  fake.state.pongs = false;
  const silent = transport.alive();
  await settle();
  run(1500);
  assert.equal(await silent, false);
  assert.equal(fake.sockets.length, 1);
  assert.equal(fake.sockets[0]?.open, true, "a silent ping alone does not close the socket");
  transport.close();
});

test("a transport closing when idle lets the requests under way finish first", async () => {
  const fake = relay((request) => (request.path === "/slow" ? "never" : { body: '"ok"' }));
  const retiring = closingWhenIdle(transportFor(fake).transport);
  await GET(retiring);
  const slow = retiring.request("GET", "/slow", {});
  await settle();
  retiring.closeWhenIdle();
  const socket = fake.sockets[0]!;
  assert.equal(socket.open, true, "a request under way keeps the socket open");
  socket.say({ t: "res", id: 2, status: 200, headers: {}, chunk: "", more: false });
  assert.equal((await slow).status, 200);
  assert.equal(socket.open, false, "closed once idle");
  const quiet = relay();
  const idle = closingWhenIdle(transportFor(quiet).transport);
  await GET(idle);
  let closed = 0;
  idle.closeWhenIdle(() => closed++);
  assert.equal(quiet.sockets[0]?.open, false, "an idle transport closes at once");
  assert.equal(closed, 1);
});

test("a retired transport keeps a slow request's socket for as long as its caller waits, even past five minutes, then closes", async () => {
  const fake = relay((request) => (request.path === "/slow" ? "never" : { body: '"ok"' }));
  const { transport, run } = transportFor(fake);
  const retiring = closingWhenIdle(transport);
  await GET(retiring);
  const caller = new AbortController();
  const slow = retiring.request("GET", "/slow", {}, undefined, caller.signal);
  const failed = assert.rejects(slow, { message: LOST });
  await settle();
  const socket = fake.sockets[0]!;
  socket.say({ t: "pong" });
  await settle();
  let closed = 0;
  retiring.closeWhenIdle(() => closed++);
  run(30_000);
  assert.throws(() => run(330_000), /No timer waiting/, "nothing closes it before its caller gives up: a page share waits seven minutes");
  assert.equal(socket.open, true);
  caller.abort();
  assert.equal(socket.open, false, "closed once its caller stopped waiting");
  assert.equal(closed, 1);
  await failed;
});

test("resume replaces a silent socket and holds requests until the winner is ready", async () => {
  const fake = relay((request) => (request.path === "/stuck" ? "never" : { body: JSON.stringify({ path: request.path }) }));
  let lost = 0;
  const { transport, run } = transportFor(fake, { onLost: () => lost++ });
  await GET(transport, "/before");
  const stuck = GET(transport, "/stuck");
  const failed = assert.rejects(stuck, { message: LOST });
  await settle();
  fake.state.pongs = false;
  const resumed = transport.resume();
  await settle();
  run(150);
  const during = GET(transport, "/during");
  await resumed;
  await failed;
  assert.equal(lost, 0, "an internal replacement is not a lost transport");
  const response = await during;
  assert.equal(JSON.parse(decoder.decode(response.body)).path, "/during");
  assert.equal(fake.sockets.length, 2);
  assert.ok(fake.sockets[0] !== undefined);
  assert.equal(fake.sockets[0].open, false, "the losing socket is closed");
  assert.deepEqual(
    fake.seen.map((request) => request.path),
    ["/before", "/stuck", "/during"],
    "the request made during resume is sent exactly once, on the replacement",
  );
  transport.close();
});

test("a late pong wins over a replacement that is still handshaking", async () => {
  const fake = relay();
  const { transport, run } = transportFor(fake, {
    create: (url) => {
      const socket = fake.create(url);
      if (fake.sockets.length === 2) socket.receive = () => {};
      return socket;
    },
  });
  await GET(transport);
  fake.state.pongs = false;
  const resumed = transport.resume();
  await settle();
  run(150);
  await settle();
  assert.equal(fake.sockets.length, 2);
  assert.ok(fake.sockets[0] !== undefined);
  fake.sockets[0].say({ t: "pong" });
  await resumed;
  assert.equal(fake.sockets[0].open, true);
  assert.ok(fake.sockets[1] !== undefined);
  assert.equal(fake.sockets[1].open, false, "the losing replacement is closed");
  transport.close();
});

test("resume dials immediately when the earlier socket is already gone", async () => {
  const fake = relay();
  const { transport } = transportFor(fake);
  await GET(transport);
  assert.ok(fake.sockets[0] !== undefined);
  fake.sockets[0].drop(1006);
  await settle();
  await transport.resume();
  assert.equal(fake.sockets.length, 2);
  assert.equal((await GET(transport)).status, 200);
  transport.close();
});

test("a JSON body travels as UTF-8 bytes", async () => {
  const fake = relay();
  const { transport } = transportFor(fake);
  await transport.request("POST", "/rpc/echo", { "Content-Type": "application/json" }, JSON.stringify({ text: "olá ✓" }));
  assert.ok(fake.seen[0] !== undefined);
  assert.equal(decoder.decode(fake.seen[0].body), '{"text":"olá ✓"}');
  assert.equal(fake.seen[0].method, "POST");
  transport.close();
});

test("a body sealed apart from the channel is opened once every part is in, and the channel goes on after it", async () => {
  const fake = relay(() => "never");
  const opened: { key: string; sealed: number[] }[] = [];
  const { transport } = transportFor(fake, {
    openBody: async (key, sealed) => {
      opened.push({ key: b64url(key), sealed: [...sealed] });
      return deflateSync(encoder.encode('{"big":true}'));
    },
  });
  const seen: string[] = [];
  transport.live(
    "/live",
    (data) => seen.push(data),
    () => {},
  );
  const pending = GET(transport, "/big");
  await settle();
  await settle();
  assert.deepEqual(fake.state.caps, [["batch", "deflate", "bin", "gcm"]]);
  const socket = fake.sockets[0]!;
  const key = "K".repeat(42) + "A";
  const sealed = Uint8Array.from({ length: 40 }, (_, i) => i);
  socket.say({ t: "res", id: 2, status: 201, headers: { etag: "v1" }, sealed: { key, size: 40 }, more: false, z: 1 });
  socket.toPhone(sealedPart(99, sealed));
  socket.toPhone(sealedPart(2, sealed.subarray(0, 30)));
  await settle();
  assert.equal(opened.length, 0);
  socket.toPhone(sealedPart(2, sealed.subarray(30)));
  socket.say({ t: "live", id: 1, data: "after" });
  const response = await pending;
  assert.deepEqual(opened, [{ key, sealed: [...sealed] }]);
  assert.equal(response.status, 201);
  assert.deepEqual(response.headers, { etag: "v1" });
  assert.equal(decoder.decode(response.body), '{"big":true}');
  assert.deepEqual(seen, ["after"]);
  transport.close();
});

test("a sealed body missing a part ends the connection at the next frame instead of waiting for it", async () => {
  const fake = relay(() => "never");
  const { transport } = transportFor(fake, { openBody: async () => new Uint8Array() });
  const pending = GET(transport);
  await settle();
  await settle();
  const socket = fake.sockets[0]!;
  socket.say({ t: "res", id: 1, status: 200, headers: {}, sealed: { key: "K".repeat(42) + "A", size: 40 }, more: false });
  socket.toPhone(sealedPart(1, new Uint8Array(30)));
  socket.say({ t: "pong" });
  await assert.rejects(pending, { message: LOST });
  assert.equal(socket.open, false);
  transport.close();
});

test("a sealed body that was altered, runs over its size or claims too much ends the connection", async () => {
  const key = "K".repeat(42) + "A";
  for (const [size, bytes, alters] of [
    [40, 40, true],
    [40, 41, false],
    [28, 28, false],
    [2 ** 40, 1, false],
  ] as const) {
    const fake = relay(() => "never");
    const { transport } = transportFor(fake, {
      openBody: async () => {
        if (alters) throw new Error("The tag does not match");
        return new Uint8Array();
      },
    });
    const pending = GET(transport);
    await settle();
    await settle();
    const socket = fake.sockets[0]!;
    socket.say({ t: "res", id: 1, status: 200, headers: {}, sealed: { key, size }, more: false });
    socket.toPhone(sealedPart(1, new Uint8Array(bytes)));
    await assert.rejects(pending, { message: LOST });
    assert.equal(socket.open, false);
    transport.close();
  }
});

test("host gone rejects pending requests as maybe run, and the next request reconnects", async () => {
  const fake = relay((request) => (request.path === "/slow" ? "never" : { body: '"again"' }));
  const { transport } = transportFor(fake);
  const slow = GET(transport, "/slow");
  const failure = assert.rejects(slow, (error) => {
    assert.equal((error as Error).message, LOST);
    assert.equal(retryKind(error), "unknown");
    return true;
  });
  await settle();
  assert.equal(fake.seen.length, 1, "the request reached the Mac");
  assert.ok(fake.sockets[0] !== undefined);
  fake.sockets[0].drop(4410);
  await failure;
  const response = await GET(transport, "/fast");
  assert.equal(decoder.decode(response.body), '"again"');
  assert.equal(fake.sockets.length, 2);
  transport.close();
});

test("the relay's gone notice, a text frame, drops the socket at once and the next request reconnects", async () => {
  const fake = relay((request) => (request.path === "/slow" ? "never" : { body: '"again"' }));
  const { transport } = transportFor(fake);
  const failure = assert.rejects(GET(transport, "/slow"), { message: LOST });
  await settle();
  const first = fake.sockets[0];
  assert.ok(first !== undefined);
  first.emit("message", { data: JSON.stringify({ t: "gone", code: 4410, reason: "host-gone" }) });
  await failure;
  assert.equal(first.open, false, "the phone hung up");
  const response = await GET(transport, "/fast");
  assert.equal(decoder.decode(response.body), '"again"');
  assert.equal(fake.sockets.length, 2);
  transport.close();
});

test("a stale pairing says to scan again, and does not reconnect", async () => {
  const fake = relay();
  fake.state.mode = "bad-token";
  const { transport, queue } = transportFor(fake);
  await assert.rejects(GET(transport), { message: OLDER_CODE });
  await settle();
  assert.equal(queue.length, 0, "no retry timer");
  await assert.rejects(GET(transport), { message: OLDER_CODE });
  assert.equal(fake.sockets.length, 1, "later requests fail fast without a socket");
  // close() ends the repair state; a fixed Mac is reachable again.
  transport.close();
  fake.state.mode = "host";
  assert.equal((await GET(transport)).status, 200);
  assert.equal(fake.sockets.length, 2);
  transport.close();
});

test("a Mac that was reset says to scan its new code, and does not reconnect", async () => {
  const fake = relay();
  fake.state.mode = "reset";
  const { transport, queue } = transportFor(fake);
  await assert.rejects(GET(transport), { name: "RelayTransportError", code: "host-reset", message: RESET });
  await settle();
  assert.equal(queue.length, 0, "no retry timer");
  await assert.rejects(GET(transport), { message: RESET });
  assert.equal(fake.sockets.length, 1, "later requests fail fast without a socket");
  transport.close();
});

test("a phone the Mac does not know says pairing is closed", async () => {
  const fake = relay();
  fake.state.mode = "unknown-phone";
  const { transport } = transportFor(fake);
  await assert.rejects(GET(transport), { message: CLOSED_PAIRING });
  await assert.rejects(GET(transport), { message: CLOSED_PAIRING });
  assert.equal(fake.sockets.length, 1);
  transport.close();
});

test("a first pairing held for Allow waits past the handshake, shows the computer's code, and goes on once allowed", async () => {
  const fake = relay();
  fake.state.mode = "held";
  const codes: (string | null)[] = [];
  const { transport, phone, run } = transportFor(fake, { onPending: (code) => void codes.push(code) });
  const ready = transport.ready();
  await settle();
  assert.deepEqual(codes, [hostPairingCode({ host: fake.host, phone: phone.publicKey })]);
  run(45_000);
  await assert.rejects(ready, { code: "lost" }, "a computer that stops repeating its notice is gone");
  const again = transport.ready();
  await settle();
  const socket = fake.sockets.at(-1)!;
  socket.pending();
  await settle();
  assert.deepEqual(codes, [codes[0], null, codes[0]], "the same code on a redial");
  socket.allow();
  await again;
  assert.deepEqual(codes.at(-1), null);
  transport.close();
});

test("a held pairing that is denied or expires is refused for good with its own words", async () => {
  for (const [refusal, code] of [
    [{ code: "unknown-phone", reason: "denied" }, "denied"],
    [{ code: "unknown-phone", reason: "expired" }, "expired"],
    [{ code: "unknown-phone" }, "expired"],
  ] as const) {
    const fake = relay();
    fake.state.mode = "held";
    const { transport } = transportFor(fake);
    const ready = transport.ready();
    await settle();
    fake.sockets[0]!.refuse(refusal);
    await assert.rejects(ready, { code });
    await assert.rejects(transport.ready(), { code }, "no redial");
    assert.equal(fake.sockets.length, 1);
    transport.close();
  }
});

test("a computer that never answers a held pairing ends the wait with the pairing window", async () => {
  const fake = relay();
  fake.state.mode = "held";
  const { transport, run } = transportFor(fake);
  const ready = transport.ready();
  await settle();
  run(11 * 60_000);
  await assert.rejects(ready, { code: "expired" });
  transport.close();
});

test("a transport that may not wait for Allow fails at once when the computer holds its hello", async () => {
  const fake = relay();
  fake.state.mode = "held";
  const codes: (string | null)[] = [];
  const { transport } = transportFor(fake, { waitForApproval: false, onPending: (code) => void codes.push(code) });
  await assert.rejects(transport.ready(), { code: "unknown-phone" });
  assert.deepEqual(codes, []);
  transport.close();
});

test("host offline says to open Milagre, and marks the request as never sent", async () => {
  const fake = relay();
  fake.state.mode = "offline";
  const { transport } = transportFor(fake);
  await assert.rejects(GET(transport), (error) => {
    assert.equal((error as Error).message, OFFLINE);
    assert.equal(retryKind(error), "unsent");
    return true;
  });
  fake.state.mode = "host";
  assert.equal((await GET(transport)).status, 200, "the next request tries again");
  assert.equal(fake.sockets.length, 2);
  transport.close();
});

test("a reply that is not from the pinned Mac is refused for good", async () => {
  const fake = relay();
  fake.state.mode = "impostor";
  const { transport } = transportFor(fake);
  await assert.rejects(GET(transport), /Scan the code again/);
  await assert.rejects(GET(transport), /Scan the code again/);
  assert.equal(fake.sockets.length, 1);
  transport.close();
});

test("one socket serves concurrent requests and a live stream", async () => {
  const fake = relay((request) => ({ body: JSON.stringify({ path: request.path }) }));
  const { transport } = transportFor(fake);
  const data: string[] = [];
  const status: boolean[] = [];
  const live = transport.live(
    "/live",
    (value) => data.push(value),
    (up) => status.push(up),
  );
  const [a, b, c] = await Promise.all([GET(transport, "/a"), GET(transport, "/b"), GET(transport, "/c")]);
  assert.deepEqual(
    [a, b, c].map((response) => JSON.parse(decoder.decode(response.body)).path),
    ["/a", "/b", "/c"],
  );
  assert.equal(fake.sockets.length, 1);
  assert.ok(fake.sockets[0] !== undefined);
  assert.deepEqual([...fake.sockets[0].lives.values()], ["/live"]);
  assert.deepEqual(status, [true]);
  const [id] = [...fake.sockets[0].lives.keys()];
  assert.ok(id !== undefined);
  fake.sockets[0].say({ t: "live", id, data: "runs" });
  fake.sockets[0].say({ t: "live", id: id + 99, data: "ignored" });
  await settle();
  assert.deepEqual(data, ["runs"]);
  live.close();
  await settle();
  assert.equal(fake.sockets[0].lives.size, 0, "the Mac is told to close the live");
  fake.sockets[0].say({ t: "live", id, data: "late" });
  await settle();
  assert.deepEqual(data, ["runs"]);
  transport.close();
});

test("an upload over several frames arrives whole", async () => {
  const fake = relay((request) => ({ body: JSON.stringify({ size: request.body.length }) }));
  const { transport } = transportFor(fake);
  const upload = random(3 * 1024 * 1024);
  const response = await transport.request("POST", "/rpc/upload", { "Content-Type": "application/octet-stream" }, upload);
  assert.equal(JSON.parse(decoder.decode(response.body)).size, upload.length);
  assert.ok(fake.seen[0] !== undefined);
  assert.deepEqual(fake.seen[0].body, upload);
  // hello + 12 chunks of 256 KiB, each under the relay's limit (the fake socket asserts it).
  assert.equal(fake.sent.length, 1 + 12);
  transport.close();
});

test("a computer whose accept lists bin gets request bodies as raw binary parts", async () => {
  const fake = relay((request) => ({ body: JSON.stringify({ size: request.body.length }) }));
  fake.state.hostCaps = ["bin", "raw-parts"];
  const { transport } = transportFor(fake);
  assert.deepEqual(await transport.hostCaps?.(), ["bin", "raw-parts"]);
  const upload = random(600 * 1024);
  const response = await transport.request("POST", "/attachments", { "Content-Type": "application/octet-stream" }, upload);
  assert.equal(JSON.parse(decoder.decode(response.body)).size, upload.length);
  assert.deepEqual(fake.seen[0]?.body, upload);
  const parts = fake.sent.slice(1);
  assert.equal(parts.length, 3);
  assert.ok(parts.reduce((total, frame) => total + frame.length, 0) < upload.length + 4096);
  transport.close();
});

test("a computer whose accept lists nothing keeps base64 request parts", async () => {
  const fake = relay((request) => ({ body: JSON.stringify({ size: request.body.length }) }));
  const { transport } = transportFor(fake);
  assert.deepEqual(await transport.hostCaps?.(), []);
  const upload = random(600 * 1024);
  await transport.request("POST", "/attachments", { "Content-Type": "application/octet-stream" }, upload);
  assert.deepEqual(fake.seen[0]?.body, upload);
  assert.ok(fake.sent.slice(1).reduce((total, frame) => total + frame.length, 0) > (upload.length * 4) / 3);
  transport.close();
});

test("a refused upload is the Mac's answer, not an exception", async () => {
  const fake = relay(() => ({ status: 413, body: '{"v":1,"error":{"message":"Upload too large"}}' }));
  const { transport } = transportFor(fake);
  const response = await transport.request("POST", "/rpc/upload", {}, "x");
  assert.equal(response.status, 413);
  transport.close();
});

test("a response over several frames is assembled", async () => {
  const big = random(600 * 1024);
  const fake = relay(() => ({ body: big, headers: { "content-type": "application/octet-stream", etag: '"v1"' } }));
  const { transport } = transportFor(fake);
  const response = await GET(transport, "/big");
  assert.deepEqual(response.body, big);
  assert.equal(response.headers.etag, '"v1"');
  transport.close();
});

test("binary deflated response parts are assembled and inflated", async () => {
  const body = JSON.stringify({ v: 1, result: "olá ✓ ".repeat(2048) });
  const fake = relay(() => ({ body, binary: true, deflate: true, chunkSize: 32 }));
  const { transport } = transportFor(fake);
  const response = await GET(transport, "/compressed");
  assert.equal(decoder.decode(response.body), body);
  assert.equal(response.status, 200);
  transport.close();
});

test("a live stream resubscribes after the socket drops, with backoff", async () => {
  const fake = relay();
  const { transport, run } = transportFor(fake);
  const data: string[] = [];
  const status: boolean[] = [];
  transport.live(
    "/live",
    (value) => data.push(value),
    (up) => status.push(up),
  );
  await settle();
  assert.deepEqual(status, [true]);
  assert.ok(fake.sockets[0] !== undefined);
  fake.sockets[0].drop(1006);
  await settle();
  assert.deepEqual(status, [true, false]);
  assert.equal(fake.sockets.length, 1, "waits for the backoff");
  run(1000); // jitter 0.5 is the exact wait
  await settle();
  assert.equal(fake.sockets.length, 2);
  assert.deepEqual(status, [true, false, true]);
  assert.ok(fake.sockets[1] !== undefined);
  const [id] = [...fake.sockets[1].lives.keys()];
  assert.ok(id !== undefined);
  fake.sockets[1].say({ t: "live", id, data: "project" });
  await settle();
  assert.deepEqual(data, ["project"]);
  // A Mac that stays offline is asked less and less often.
  fake.state.mode = "offline";
  fake.sockets[1].drop(4410);
  await settle();
  for (const wait of [1000, 2000, 5000, 10000, 30000, 30000]) {
    run(wait);
    await settle();
  }
  assert.equal(fake.sockets.length, 2 + 6);
  transport.close();
});

test("a refused live (too many on one connection) retries later", async () => {
  const fake = relay();
  const { transport, run } = transportFor(fake);
  const status: boolean[] = [];
  transport.live(
    "/live",
    () => {},
    (up) => status.push(up),
  );
  await settle();
  assert.ok(fake.sockets[0] !== undefined);
  const [id] = [...fake.sockets[0].lives.keys()];
  assert.ok(id !== undefined);
  fake.sockets[0].say({ t: "live-close", id, code: 1013 });
  await settle();
  assert.deepEqual(status, [true, false]);
  run(1000);
  await settle();
  assert.deepEqual(status, [true, false, true]);
  assert.equal(fake.sockets.length, 1, "same socket");
  transport.close();
});

test("a pairing refused while a live is open stops the live from retrying", async () => {
  const fake = relay();
  const { transport, queue } = transportFor(fake);
  const status: boolean[] = [];
  transport.live(
    "/live",
    () => {},
    (up) => status.push(up),
  );
  await settle();
  fake.state.mode = "unknown-phone";
  assert.ok(fake.sockets[0] !== undefined);
  fake.sockets[0].drop(1006);
  await settle();
  const retry = queue.find((timer) => timer.ms === 1000);
  assert.ok(retry);
  retry.fn();
  await settle();
  assert.equal(
    queue.some((timer) => timer.ms === 2000),
    false,
    "no further retries after a refusal",
  );
  assert.deepEqual(status, [true, false]);
  transport.close();
});

test("a request timeout with no received frames closes the socket and the next request dials fresh", async () => {
  const fake = relay((request) => (request.path === "/slow" ? "never" : { body: '"fresh"' }));
  const { transport, run } = transportFor(fake);
  const slow = GET(transport, "/slow");
  await settle();
  run(30000);
  await assert.rejects(slow, { message: LOST });
  assert.ok(fake.sockets[0] !== undefined);
  assert.equal(fake.sockets[0].open, false);
  assert.equal(decoder.decode((await GET(transport, "/fresh")).body), '"fresh"');
  assert.equal(fake.sockets.length, 2);
  transport.close();
});

test("a request timeout leaves a socket that has received frames alone", async () => {
  const fake = relay(() => "never");
  const { transport, run } = transportFor(fake);
  const pending = GET(transport, "/slow");
  const failure = assert.rejects(pending, { message: LOST });
  await settle();
  run(20000);
  await settle();
  run(30000);
  assert.ok(fake.sockets[0] !== undefined);
  assert.equal(fake.sockets[0].open, true, "the pong proves the socket is still alive");
  assert.equal(fake.sockets.length, 1);
  transport.close();
  await failure;
});

test("pings go out every 20 s and a socket silent for 45 s is dropped", async () => {
  const fake = relay();
  const { transport, run, queue } = transportFor(fake);
  await GET(transport);
  run(20000);
  await settle();
  assert.equal(fake.state.ping, 1);
  assert.ok(
    queue.some((timer) => timer.ms === 20000),
    "the next ping is scheduled",
  );
  // The pong restarted the silence timer, so the socket is still alive.
  assert.ok(fake.sockets[0] !== undefined);
  assert.equal(fake.sockets[0].open, true);
  // A Mac that never answers: the silence timer fires, the request fails and the socket is closed.
  const silent = relay(() => "never");
  const quiet = transportFor(silent);
  const hang = quiet.transport.request("GET", "/x", {});
  await settle();
  quiet.run(45000);
  await assert.rejects(hang, { message: LOST });
  assert.ok(silent.sockets[0] !== undefined);
  assert.equal(silent.sockets[0].open, false);
  assert.equal(quiet.queue.length, 0, "a dead socket leaves no timers");
  transport.close();
});

test("a ping timer that fires after its socket ended schedules nothing", async () => {
  const fake = relay();
  const { transport, queue } = transportFor(fake);
  await GET(transport);
  const ping = queue.find((timer) => timer.ms === 20000);
  assert.ok(ping, "a ping is scheduled");
  transport.close();
  assert.equal(queue.length, 0);
  // The timer was already on its way out when the socket ended.
  ping.fn();
  assert.equal(queue.length, 0, "a dead connection keeps no ping timer");
});

test("close() rejects what is pending and leaves nothing running", async () => {
  const fake = relay(() => "never");
  const { transport, queue } = transportFor(fake);
  const hang = transport.request("GET", "/x", {});
  await settle();
  transport.close();
  await assert.rejects(hang, { message: LOST });
  assert.ok(fake.sockets[0] !== undefined);
  assert.equal(fake.sockets[0].closedByPhone !== undefined, true);
  assert.equal(queue.length, 0);
});

test("the hello is for the pinned Mac and names this phone", async () => {
  const fake = relay();
  const { transport, phone } = transportFor(fake);
  await GET(transport);
  assert.ok(fake.sent[0] !== undefined);
  assert.equal(fake.sent[0][0], 0x01);
  assert.deepEqual(fake.sent[0].slice(33, 65), phone.publicKey);
  transport.close();
});

test("ready() handshakes once; onLost fires when the socket drops, not on close()", async () => {
  const fake = relay();
  let lost = 0;
  const { transport } = transportFor(fake, { onLost: () => lost++ });
  const hellos = () => fake.sent.filter((frame) => frame[0] === 0x01).length;
  await transport.ready();
  assert.equal(hellos(), 1);
  await transport.ready();
  assert.equal(hellos(), 1);
  assert.equal(lost, 0);
  assert.ok(fake.sockets[0] !== undefined);
  fake.sockets[0].drop(1006);
  await settle();
  assert.equal(lost, 1);
  await transport.ready();
  assert.equal(hellos(), 2);
  transport.close();
  await settle();
  assert.equal(lost, 1, "close() is not a loss");
});

test("onLost is not called for a failed handshake", async () => {
  const fake = relay();
  fake.state.mode = "bad-token";
  let lost = 0;
  const { transport } = transportFor(fake, { onLost: () => lost++ });
  await assert.rejects(transport.ready(), { message: OLDER_CODE });
  await settle();
  assert.equal(lost, 0);
  transport.close();
});

test("a throwing consumer during close() does not leave the transport unable to report a later loss", async () => {
  const fake = relay();
  let lost = 0;
  const { transport } = transportFor(fake, { onLost: () => lost++ });
  transport.live(
    "/live",
    () => {},
    (up) => {
      if (!up) throw new Error("consumer bug");
    },
  );
  await settle();
  assert.throws(() => transport.close(), /consumer bug/);
  await transport.ready();
  fake.sockets.at(-1)!.drop(1006);
  await settle();
  assert.equal(lost, 1, "the closing flag must not stay set after a throwing close()");
  transport.close();
});

test("an onLost that throws cannot skip the teardown: what was pending still fails", async () => {
  const fake = relay(() => "never");
  const { transport } = transportFor(fake, {
    onLost: () => {
      throw new Error("supervisor bug");
    },
  });
  const pending = GET(transport);
  await settle();
  assert.ok(fake.sockets[0] !== undefined);
  fake.sockets[0].drop(1006);
  await assert.rejects(pending, { message: LOST });
  transport.close();
});

test("the hello carries the phone's name when it has one", async () => {
  const fake = relay();
  const named = transportFor(fake, { name: "Victor's iPhone" });
  await named.transport.ready();
  named.transport.close();
  const unnamed = transportFor(fake);
  await unnamed.transport.ready();
  unnamed.transport.close();
  assert.deepEqual(fake.state.names, ["Victor's iPhone", null]);
});

test("the hello asks for batches, and a batch from the Mac is dispatched one message at a time, in order", async () => {
  const fake = relay();
  const { transport } = transportFor(fake);
  const seen: string[] = [];
  const live = transport.live(
    "/live",
    (data) => seen.push(data),
    () => {},
  );
  await settle();
  assert.deepEqual(fake.state.caps, [["batch", "deflate", "bin"]]);
  const socket = fake.sockets[0]!;
  const pings = fake.state.ping;
  socket.say({
    t: "batch",
    items: [{ t: "live", id: 1, data: "a" }, { t: "ping" }, { t: "live", id: 1, data: "b" }, { t: "live-close", id: 1 }],
  });
  await settle();
  await settle();
  assert.deepEqual(seen, ["a", "b"]);
  assert.equal(fake.sent.filter((bytes) => bytes.length > 0).length >= 2, true, "the ping inside the batch was answered");
  assert.equal(pings, fake.state.ping, "a ping from the Mac is answered with a pong, not a ping");
  live.close();
  transport.close();
});
