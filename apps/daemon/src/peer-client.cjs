const { EventEmitter } = require("node:events");
const { randomBytes } = require("node:crypto");
const zlib = require("node:zlib");
const { phoneHello, phoneFinish, phonePairingCode, fromB64url } = require("@milagre/shared/relay-crypto");
const { createFrameReader, createFrameWriter, MAX_FRAME_BYTES } = require("@milagre/shared/peer-frames");
const { deadlineFor } = require("./client.cjs");
const { createPeerStreams } = require("./peer-streams.cjs");
const { VERSION, MAX_PENDING } = require("./protocol.cjs");

const ACCEPT = 0x02;
const REFUSED = 0x04;
const PENDING = 0x05;
const HANDSHAKE_MS = 15_000;
const PING_MS = 20_000;
const SILENCE_MS = 45_000;
const ANSWER_MS = 3_000;
const ALLOW_MS = 11 * 60_000;
const CLOSE_BY_HOST = 1000;
const CLOSE_HOST_OFFLINE = 4404;
const CLOSE_RELAY_BUSY = 4503;
const CLOSE_ROOM_FULL = 4429;
const DESKTOP_PEER = "desktop-peer-v1";
const PEER_TCP = "peer-tcp-v1";
const BATCH_CAP = "batch";
const FRAME_DEFLATE_CAP = "zframe";
const MAX_PAGES = 1024;
const MAX_PAGED_CHARS = 128 * 1024 * 1024;
const MAX_INFLATED_FRAME = 2 * MAX_FRAME_BYTES + 1024 * 1024;
const FINAL = new Set(["denied", "unknown-phone", "reset", "bad-token", "kind", "bad-host", "keys"]);
const decoder = new TextDecoder();

class PeerError extends Error {
  /** @param {string} code @param {boolean} [final] */
  constructor(code, final = FINAL.has(code)) {
    super(`Couldn't connect to the computer (${code})`);
    this.name = "PeerError";
    this.code = code;
    this.final = final;
  }
}

function refusalCode(refusal) {
  const { code, reason } = refusal ?? {};
  if (code === "unknown-phone") return reason === "denied" ? "denied" : reason === "busy" ? "busy" : "unknown-phone";
  if (code === "bad-token") return reason === "reset" ? "reset" : "bad-token";
  if (code === "bad-hello") return reason === "kind" ? "kind" : "bad-hello";
  return "lost";
}

function closeError(code, { open, answered }) {
  if (open) return new PeerError(!answered && code === CLOSE_BY_HOST ? "outdated" : "lost");
  const waits = code === CLOSE_HOST_OFFLINE || code === CLOSE_RELAY_BUSY;
  return new PeerError(code === CLOSE_ROOM_FULL ? "full" : waits ? "offline" : "lost");
}

function goneCode(text) {
  try {
    const notice = JSON.parse(text);
    return notice?.t === "gone" ? notice.code : undefined;
  } catch {
    return undefined;
  }
}

function toBytes(data) {
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return null;
}
function openMessage(channel, bytes) {
  const plain = channel.openRaw(bytes);
  if (plain[0] !== 0x02) return JSON.parse(decoder.decode(plain));
  return JSON.parse(zlib.inflateRawSync(plain.subarray(1), { maxOutputLength: MAX_INFLATED_FRAME }).toString("utf8"));
}
function lostResponse(request, error) {
  if (request.id && request.method === "app-update:install-version") request.resolve({ delivery: "unknown" });
  else if (request.id && request.method === "agent:install-offer") request.resolve({ ok: false, delivery: "unknown" });
  else request.reject(error);
}
const defaultRandom = (n) => new Uint8Array(randomBytes(n));

async function readAllPages(call, { pageId, pageCount }, maxPagedChars) {
  if (!Number.isSafeInteger(pageCount) || pageCount < 1 || pageCount > MAX_PAGES) throw new Error("The daemon sent an invalid paged response");
  const parts = [];
  let chars = 0;
  for (let index = 0; index < pageCount; index++) {
    const part = await call("daemon:result-page", [pageId, index]);
    if (typeof part !== "string") throw new Error("The daemon sent an invalid paged response");
    chars += part.length;
    if (chars > maxPagedChars) throw new Error("The daemon's paged response is too large");
    parts.push(part);
  }
  return JSON.parse(parts.join(""));
}

/** Resolves true when `waiters` hears a frame within `ms` of `ping()`, false otherwise. */
function answersWithin(waiters, ping, ms) {
  return new Promise((resolve) => {
    const answered = (yes) => {
      clearTimeout(timer);
      waiters.delete(heard);
      resolve(yes);
    };
    const heard = () => answered(true);
    const timer = setTimeout(() => answered(false), ms);
    waiters.add(heard);
    ping();
  });
}
const defaultSocket = (url) => new WebSocket(url);

/**
 * Opens one paired-desktop channel to a computer and reads its daemon:status: over the relay (`url` is its base, e.g.
 * wss://relay.milagre.cloud) or the LAN (ws://<address>:8798); both serve /v1/phone?id=<hostId>. The hello carries
 * `kind: "desktop"` and this Mac's `name`; `hostKey` is the Mac's box key pinned from its link. Resolves with a client
 * shaped like @milagre/daemon/client's `connect` (call, close, status, "event", "close"), so daemon-runtime.cjs drives
 * it as it drives the socket. Rejects with a PeerError. `onPending(code)` runs once if the Mac holds this first pairing for
 * its owner's Allow, with the six digits that Mac shows beside the request; `signal` cancels the attempt ("cancelled").
 * @param {{
 *   url: string; hostId: string; hostKey: string; token: string; identity: any; name?: string;
 *   onPending?: (code: string) => void; signal?: AbortSignal; random?: (n: number) => Uint8Array; createSocket?: (url: string) => any;
 *   timeoutMs?: number; maxPagedChars?: number; acceptStream?: (target: string, port: number) => import("node:net").Socket;
 * }} options
 */
async function connectPeer({
  url,
  hostId,
  hostKey,
  token,
  identity,
  name,
  onPending,
  signal,
  random = defaultRandom,
  createSocket = defaultSocket,
  acceptStream,
  timeoutMs = 30_000,
  maxPagedChars = MAX_PAGED_CHARS,
}) {
  if (signal?.aborted) throw new PeerError("cancelled");
  let host, hello;
  try {
    host = fromB64url(hostKey);
    hello = phoneHello({ phone: identity, host, token, random, name, kind: "desktop", caps: [BATCH_CAP, FRAME_DEFLATE_CAP] });
  } catch {
    throw new PeerError("keys");
  }
  const socket = createSocket(`${url.replace(/\/+$/, "")}/v1/phone?id=${encodeURIComponent(hostId)}`);
  socket.binaryType = "arraybuffer";
  const client = Object.assign(new EventEmitter(), {
    closed: false,
    /** @type {any} */
    status: undefined,
    /** @type {(method: string, args?: unknown[]) => Promise<any>} */
    call: async () => undefined,
    close: () => {},
    /** @type {(beforeClose?: () => void) => void} */
    closeWhenIdle: () => {},
    keepOpen: () => {},
    /** @type {(ms?: number) => Promise<boolean>} */
    ping: async () => false,
    /** @type {(target: string, port: number) => Promise<import("node:stream").Duplex>} */
    openStream: async () => {
      throw new Error("Not connected");
    },
  });
  const pending = new Map();
  const queued = [];
  const listening = new Set();
  const reader = createFrameReader("evt");
  const writer = createFrameWriter("rpc");
  /** @type {import("@milagre/shared/relay-crypto").Channel | null} */
  let channel = null;
  let nextId = 0;
  const streams = createPeerStreams({
    ...(acceptStream ? { dial: acceptStream } : {}),
    send: (message) => {
      if (channel && !client.closed) send(channel.seal(message));
    },
    onIdle: () => closeIfIdle(),
  });
  let answered = false;
  /** @type {Error | null} */
  let failure = null;
  let paging = 0;
  /** @type {(() => void) | null} */
  let whenIdle = null;
  function closeIfIdle() {
    if (!whenIdle || client.closed || pending.size > 0 || queued.length > 0 || paging > 0 || streams.size > 0) return;
    const before = whenIdle;
    whenIdle = null;
    try {
      before();
    } catch {}
    client.close();
  }
  let handshake, silence, ping, allowDeadline;
  /** @type {{ resolve: (value: unknown) => void; reject: (error: Error) => void } | null} */
  let settle = null;
  const opened = new Promise((resolve, reject) => {
    settle = { resolve, reject };
  });

  function end(error) {
    if (client.closed) return;
    client.closed = true;
    failure = error;
    for (const timer of [handshake, silence, ping, allowDeadline]) clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    try {
      socket.close();
    } catch {}
    for (const request of [...pending.values(), ...queued]) {
      clearTimeout(request.timeout);
      lostResponse(request, new Error("Daemon connection closed"));
    }
    pending.clear();
    queued.length = 0;
    streams.close();
    if (settle) {
      settle.reject(error);
      settle = null;
    } else client.emit("close");
  }
  function cancel() {
    end(new PeerError("cancelled"));
  }
  signal?.addEventListener("abort", cancel, { once: true });
  function send(bytes) {
    try {
      socket.send(bytes);
    } catch {
      end(new PeerError("lost"));
    }
  }
  function heard() {
    clearTimeout(silence);
    silence = setTimeout(() => end(new PeerError("lost")), SILENCE_MS);
    for (const answered of listening) answered();
  }
  function tick() {
    if (client.closed || !channel) return;
    send(channel.seal({ t: "ping" }));
    ping = setTimeout(tick, PING_MS);
  }
  function waitForAllow() {
    clearTimeout(handshake);
    if (allowDeadline) return;
    allowDeadline = setTimeout(() => end(new PeerError("unknown-phone")), ALLOW_MS);
    try {
      onPending?.(phonePairingCode({ phone: identity, host }));
    } catch {}
  }
  function receive(frame) {
    if (frame?.v !== VERSION) return end(new PeerError("outdated"));
    if (frame.event) {
      client.emit("event", frame.event);
      return;
    }
    answered = true;
    const request = pending.get(frame.id);
    if (!request) return;
    pending.delete(frame.id);
    clearTimeout(request.timeout);
    drain();
    if (frame.error) request.reject(Object.assign(new Error(frame.error.message), { code: frame.error.code }));
    else if (frame.pages) request.resolve(readPages(frame.pages));
    else request.resolve(frame.result);
    closeIfIdle();
  }
  async function readPages(pages) {
    paging++;
    try {
      return await readAllPages(client.call, pages, maxPagedChars);
    } finally {
      paging--;
      closeIfIdle();
    }
  }

  socket.addEventListener("open", () => {
    if (!client.closed) send(hello.message);
  });
  socket.addEventListener("error", () => {});
  socket.addEventListener("close", (event) => end(closeError(event?.code, { open: !!channel, answered })));
  socket.addEventListener("message", (event) => {
    if (client.closed) return;
    if (typeof event?.data === "string") return end(closeError(goneCode(event.data), { open: !!channel, answered }));
    const bytes = toBytes(event?.data);
    if (!bytes?.length) return end(new PeerError("lost"));
    heard();
    if (channel) {
      const frames = [];
      try {
        const message = /** @type {any} */ (openMessage(channel, bytes));
        const items = message?.t === "batch" ? message.items : [message];
        if (!Array.isArray(items)) throw new Error("Malformed batch");
        for (const item of items) {
          if (item?.t === "pong") continue;
          if (streams.isStreamMessage(item)) {
            streams.receive(item);
            continue;
          }
          const read = reader.read(item);
          if (read) frames.push(read.frame);
        }
      } catch {
        return end(new PeerError("lost"));
      }
      for (const frame of frames) {
        if (client.closed) return;
        receive(frame);
      }
      return;
    }
    if (bytes[0] === PENDING) return waitForAllow();
    clearTimeout(handshake);
    clearTimeout(allowDeadline);
    if (bytes[0] === REFUSED) {
      let refusal = null;
      try {
        refusal = JSON.parse(decoder.decode(bytes.subarray(1)));
      } catch {}
      return end(new PeerError(refusalCode(refusal)));
    }
    if (bytes[0] !== ACCEPT) return end(new PeerError("lost"));
    try {
      channel = phoneFinish({ ephemeral: hello.ephemeral, phone: identity, host, reply: bytes });
    } catch {
      return end(new PeerError("bad-host"));
    }
    ping = setTimeout(tick, PING_MS);
    settle?.resolve(undefined);
    settle = null;
  });
  handshake = setTimeout(() => end(new PeerError("lost")), HANDSHAKE_MS);

  function start(request) {
    if (client.closed || !channel) {
      clearTimeout(request.timeout);
      return request.reject(new Error("Daemon connection closed"));
    }
    const id = ++nextId;
    let texts;
    try {
      texts = writer.write(JSON.stringify({ v: VERSION, id, method: request.method, args: request.args, pages: true }));
    } catch (error) {
      clearTimeout(request.timeout);
      return request.reject(error);
    }
    request.id = id;
    pending.set(id, request);
    for (const text of texts) send(channel.sealEncoded(text));
  }
  function drain() {
    while (queued.length > 0 && pending.size < MAX_PENDING) start(queued.shift());
  }
  client.call = (method, args = []) =>
    new Promise((resolve, reject) => {
      if (client.closed || !channel) return reject(new Error("Daemon connection closed"));
      /** @type {{ id: number; method: string; args: unknown[]; resolve: (value: any) => void; reject: (error: Error) => void; timeout?: ReturnType<typeof setTimeout> }} */
      const request = { id: 0, method, args, resolve, reject };
      request.timeout = setTimeout(
        () => {
          pending.delete(request.id);
          const index = queued.indexOf(request);
          if (index >= 0) queued.splice(index, 1);
          lostResponse(request, new Error(`Timed out: ${method}. It may still be running; do not retry a mutation without checking state.`));
          drain();
          closeIfIdle();
        },
        deadlineFor(method, timeoutMs),
      );
      if (pending.size >= MAX_PENDING) queued.push(request);
      else start(request);
    });
  client.close = () => end(new PeerError("lost"));
  client.openStream = (target, port) => {
    if (client.closed || !channel) return Promise.reject(new Error("Daemon connection closed"));
    if (!client.status?.capabilities?.includes(PEER_TCP))
      return Promise.reject(
        Object.assign(new Error("This computer's Milagre is too old to open its pages here. Update it, then try again."), { code: "outdated" }),
      );
    return streams.open(target, port);
  };
  client.closeWhenIdle = (beforeClose = () => {}) => {
    whenIdle = beforeClose;
    closeIfIdle();
  };
  client.keepOpen = () => {
    whenIdle = null;
  };
  client.ping = (ms = ANSWER_MS) =>
    client.closed || !channel ? Promise.resolve(false) : answersWithin(listening, () => channel && send(channel.seal({ t: "ping" })), ms);

  await opened;
  let status;
  try {
    status = await client.call("daemon:status");
  } catch (error) {
    const reason = failure;
    client.close();
    throw reason ?? error;
  }
  if (!status?.capabilities?.includes(DESKTOP_PEER) || !Array.isArray(status.methods)) {
    client.close();
    throw new PeerError("outdated");
  }
  client.status = status;
  signal?.removeEventListener("abort", cancel);
  return client;
}

module.exports = { connectPeer, PeerError };
