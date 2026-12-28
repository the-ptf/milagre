const { hostAccept, hostPairingCode, b64url, fromB64url, RelayAuthError } = require("@milagre/shared/relay-crypto");
const { splitBody, splitBodyBytes, createAssembler, encodeBinary, decodeFrame, sealedPart, GCM_CAP, MAX_RESPONSE } = require("@milagre/shared/relay-rpc");
const { RAW_PARTS } = require("@milagre/shared/attachment-upload");
const { createCipheriv, randomBytes } = require("node:crypto");
const { promisify } = require("node:util");
const zlib = require("node:zlib");
const { openPeerChannel } = require("./peer-channel.cjs");

const OPEN = 1,
  DATA = 2,
  CLOSE = 3;
const ERROR_MARK = 0x04;
const PENDING_MARK = 0x05;
const PENDING_REPEAT_MS = 10_000;
const IDLE_MS = 120_000;
const LIVE_ORIGIN = "milagre-app://phone";
const MAX_LIVE = 8;
const MAX_INFLIGHT = 16;
const MAX_QUEUED = 64;
const MAX_QUEUED_BYTES = 16 * 1024 * 1024;
const MAX_QUEUE_WAIT = 20_000;
const MAX_UPLOAD = 8 * 1024 * 1024;
const REQUEST_TIMEOUT = 340_000;
const { SEALED_HEADER, SEALED_VALUE, PHONE_HEADER } = require("./sealed-channel.cjs");

const { HEADER: FLEET_HEADER } = require("./fleet-policy.cjs");
const BLOCKED_HEADERS = new Set([
  "host",
  "origin",
  "authorization",
  "connection",
  "content-length",
  "transfer-encoding",
  "upgrade",
  "cookie",
  FLEET_HEADER,
  SEALED_HEADER,
  PHONE_HEADER,
]);
const FORWARDED_HEADERS = ["content-type", "etag"];
const encoder = new TextEncoder();
const deflateRaw = promisify(zlib.deflateRaw);
const BATCH_CAP = "batch";
const FRAME_DEFLATE_CAP = "zframe";
const DEFLATE_CAP = "deflate";
const BIN_CAP = "bin";
const HOST_CAPS = [BIN_CAP, RAW_PARTS];
const MIN_DEFLATE = 1024;
const MIN_GCM = 32 * 1024;
const BATCH_MS = 50;
const BATCH_BYTES = 512 * 1024;
const BATCH_HEAD = encoder.encode('{"t":"batch","items":[');
const BATCH_TAIL = encoder.encode("]}");
const COMMA = encoder.encode(",");

function joinBatch(items) {
  let size = BATCH_HEAD.length + BATCH_TAIL.length + COMMA.length * (items.length - 1);
  for (const item of items) size += item.length;
  const out = new Uint8Array(size);
  let at = 0;
  const put = (bytes) => {
    out.set(bytes, at);
    at += bytes.length;
  };
  put(BATCH_HEAD);
  items.forEach((item, index) => {
    if (index) put(COMMA);
    put(item);
  });
  put(BATCH_TAIL);
  return out;
}
async function deflateFrame(plain) {
  const compressed = await deflateRaw(plain, { level: 6 });
  const framed = new Uint8Array(1 + compressed.length);
  framed[0] = 0x02;
  framed.set(compressed, 1);
  return framed;
}
function sendSealed({ current, conn, record, plain, sendFrame, drop }) {
  if (!record.zframe) return sendFrame(current, DATA, conn, record.channel.sealEncoded(plain));
  record.sendingBytes += plain.length;
  record.sending = record.sending.then(async () => {
    try {
      if (current.conns.get(conn) !== record || !record.channel) return;
      const encoded = plain.length >= MIN_DEFLATE ? await deflateFrame(plain) : plain;
      if (current.conns.get(conn) === record && record.channel) sendFrame(current, DATA, conn, record.channel.sealEncoded(encoded));
    } catch {
      try {
        drop();
      } catch {}
    } finally {
      record.sendingBytes -= plain.length;
    }
  });
  return record.sending;
}
const PENDING_NOTICE = new Uint8Array([PENDING_MARK, ...encoder.encode('{"t":"pending"}')]);
const NOT_ALLOWED = { denied: { reason: "denied" }, busy: { reason: "busy" }, expired: { reason: "expired" } };

function frame(type, conn, payload = new Uint8Array()) {
  const out = new Uint8Array(9 + payload.length);
  out[0] = type;
  new DataView(out.buffer).setBigUint64(1, conn);
  out.set(payload, 9);
  return out;
}

const tooLarge = encoder.encode(JSON.stringify({ v: 1, error: { message: "Upload too large" } }));
const tooManyRequests = encoder.encode(JSON.stringify({ v: 1, error: { message: "Too many requests" } }));
const routeOk = (path) => typeof path === "string" && path.startsWith("/") && !path.startsWith("//");

function sealBody(body) {
  const key = randomBytes(32);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  return { key: b64url(key), bytes: Buffer.concat([nonce, cipher.update(body), cipher.final(), cipher.getAuthTag()]) };
}

function sendResponse({ current, conn, record, id, status, headers, body, z, sendMessage, flushBatch, sendFrame, diagnostics }) {
  if (record.gcm && body.length >= MIN_GCM) {
    const { key, bytes } = sealBody(body);
    sendMessage(current, conn, record, { t: "res", id, status, headers, sealed: { key, size: bytes.length }, more: false, ...(z ? { z: 1 } : {}) });
    for (const chunk of splitBodyBytes(bytes)) if (current.conns.get(conn) === record) sendFrame(current, DATA, conn, sealedPart(id, chunk));
    return;
  }
  if (record.bin) {
    const parts = splitBodyBytes(body);
    parts.forEach((chunk, index) => {
      flushBatch(current, conn, record);
      if (current.conns.get(conn) !== record || !record.channel) return;
      const plain = encodeBinary({ t: "res", id, status, headers, more: index < parts.length - 1, ...(z ? { z: 1 } : {}) }, chunk);
      diagnostics?.message("out", "res");
      sendFrame(current, DATA, conn, record.channel.sealEncoded(plain));
    });
    return;
  }
  const parts = splitBody(body);
  parts.forEach((chunk, index) =>
    sendMessage(current, conn, record, { t: "res", id, status, headers, chunk, more: index < parts.length - 1, ...(z ? { z: 1 } : {}) }),
  );
}

function acceptHello(bytes, { identity, phones, canPair, token, random }) {
  return hostAccept({
    host: identity.box,
    hello: bytes,
    isKnown: (id) => phones.isKnown(id),
    fleetAccess: phones.fleetAccess,
    canPair: (id) => !!canPair(id),
    token,
    random,
    caps: HOST_CAPS,
  });
}

function connectionRecord() {
  return {
    state: "hello",
    channel: null,
    lives: new Map(),
    inflight: 0,
    queue: [],
    queuedBytes: 0,
    uploads: new Map(),
    rejected: new Set(),
    assembler: createAssembler(),
    helloTimer: null,
    idleTimer: null,
    heardAt: 0,
    proven: false,
    seenName: undefined,
    key: null,
    kind: null,
    peer: null,
    abort: null,
    pendingTimer: null,
    batch: false,
    batched: [],
    batchedBytes: 0,
    batchTimer: null,
    sending: Promise.resolve(),
    sendingBytes: 0,
  };
}

function closeLives(record) {
  for (const live of record.lives.values()) {
    try {
      live.close(1001);
    } catch {}
  }
  record.lives.clear();
}
function release(record) {
  clearTimeout(record.helloTimer);
  clearTimeout(record.idleTimer);
  clearTimeout(record.batchTimer);
  record.batched.length = 0;
  record.abort?.abort();
  clearInterval(record.pendingTimer);
  closeLives(record);
  record.peer?.close();
  for (const queued of record.queue.splice(0)) clearTimeout(queued.expiry);
  record.queuedBytes = 0;
}

function openRecord(record, accepted, kind) {
  clearTimeout(record.helloTimer);
  Object.assign(record, {
    channel: accepted.channel,
    state: "open",
    kind,
    batch: accepted.caps.includes(BATCH_CAP),
    deflate: accepted.caps.includes(DEFLATE_CAP),
    bin: accepted.caps.includes(BIN_CAP),
    gcm: accepted.caps.includes(GCM_CAP),
    zframe: kind === "computer" && accepted.caps.includes(FRAME_DEFLATE_CAP),
  });
}
function watchIdle(record, idleMs, drop) {
  clearTimeout(record.idleTimer);
  record.heardAt = Date.now();
  const check = () => {
    const left = record.heardAt + idleMs - Date.now();
    if (left > 0) record.idleTimer = setTimeout(check, left).unref();
    else drop();
  };
  record.idleTimer = setTimeout(check, idleMs).unref();
}
function markProven(record, phones) {
  if (record.proven) return;
  record.proven = true;
  if (record.seenName !== undefined) void Promise.resolve(phones.seen?.(record.key, { name: record.seenName })).catch(() => {});
}

async function waitForAllow(current, conn, record, accepted, { identity, kind, awaitAllow, diagnostics, sendFrame, pendingRepeatMs }) {
  if (!awaitAllow) return "expired";
  record.state = "pending";
  clearTimeout(record.helloTimer);
  const abort = new AbortController();
  record.abort = abort;
  const notice = () => {
    if (current.conns.get(conn) !== record) return;
    diagnostics?.mark("pending");
    sendFrame(current, DATA, conn, PENDING_NOTICE);
  };
  try {
    const verdict = await awaitAllow({
      key: accepted.phoneKey,
      name: accepted.name,
      kind,
      code: hostPairingCode({ host: identity.box, phone: fromB64url(accepted.phoneKey) }),
      signal: abort.signal,
      waiting() {
        if (record.pendingTimer || record.abort !== abort || abort.signal.aborted) return;
        notice();
        record.pendingTimer = setInterval(notice, pendingRepeatMs);
      },
    });
    return verdict === "allowed" || current.conns.get(conn) === record ? verdict : "gone";
  } catch {
    abort.abort();
    return "dropped";
  } finally {
    if (record.abort === abort) {
      clearInterval(record.pendingTimer);
      record.pendingTimer = null;
      record.abort = null;
    }
  }
}

function createPhoneChannels({
  identity,
  phones,
  token,
  bridgeUrl,
  canPair,
  retired = false,
  WebSocket,
  fetch: fetchBridge,
  random,
  helloMs,
  openPeer,
  awaitAllow,
  pendingRepeatMs = PENDING_REPEAT_MS,
  idleMs = IDLE_MS,
  queueWaitMs = MAX_QUEUE_WAIT,
  batchMs = BATCH_MS,
  diagnostics = null,
}) {
  const sendFrame = (current, type, conn, payload) => current.send(frame(type, conn, payload));
  const seal = (current, conn, record, plain) => sendSealed({ current, conn, record, plain, sendFrame, drop: () => dropOwn(current, conn, record, true) });
  function sendMessage(current, conn, record, message) {
    const urgent = (message.t === "res" && message.more === false) || message.t === "live-close";
    diagnostics?.message("out", message.t);
    sendEncoded(current, conn, record, encoder.encode(JSON.stringify(message)), urgent);
  }
  function sendEncoded(current, conn, record, encoded, urgent = false) {
    if (current.conns.get(conn) !== record || !record.channel) return;
    if (!record.batch) return seal(current, conn, record, encoded);
    if (record.batched.length && record.batchedBytes + encoded.length > BATCH_BYTES) flushBatch(current, conn, record);
    record.batched.push(encoded);
    record.batchedBytes += encoded.length;
    if (urgent || record.batchedBytes >= BATCH_BYTES) return flushBatch(current, conn, record);
    record.batchTimer ??= setTimeout(() => flushBatch(current, conn, record), batchMs);
  }
  function flushBatch(current, conn, record) {
    clearTimeout(record.batchTimer);
    record.batchTimer = null;
    const items = record.batched.splice(0);
    record.batchedBytes = 0;
    if (!items.length || current.conns.get(conn) !== record || !record.channel) return;
    seal(current, conn, record, items.length === 1 ? items[0] : joinBatch(items));
  }

  function dropConn(current, conn, notify) {
    const record = current.conns.get(conn);
    if (!record) return;
    current.conns.delete(conn);
    release(record);
    if (notify) sendFrame(current, CLOSE, conn);
  }
  function dropOwn(current, conn, record, notify) {
    if (current.conns.get(conn) === record) dropConn(current, conn, notify);
  }

  function refuse(current, conn, code, extra) {
    diagnostics?.mark("error");
    sendFrame(current, DATA, conn, new Uint8Array([ERROR_MARK, ...encoder.encode(JSON.stringify({ t: "error", code, ...extra }))]));
    dropConn(current, conn, true);
  }

  async function hello(current, conn, record, bytes) {
    record.state = "accepting";
    if (retired) return refuse(current, conn, "bad-token", { reason: "reset" });
    let accepted;
    try {
      accepted = acceptHello(bytes, { identity, phones, canPair, token, random });
    } catch (error) {
      if (error instanceof RelayAuthError) return refuse(current, conn, error.code);
      return refuse(current, conn, "bad-hello");
    }
    const kind = accepted.kind === "desktop" ? "computer" : "phone";
    if (kind === "computer" && !openPeer) return refuse(current, conn, "bad-hello", { reason: "kind" });
    if (!accepted.fleet && phones.migrated?.(accepted.phoneKey)) {
      if (!phones.fleetAccess?.(accepted.phoneKey, kind)) return refuse(current, conn, "bad-token");
      accepted.fleet = true;
      accepted.firstPairing = false;
    }
    record.fleet = accepted.fleet;
    const stored = accepted.firstPairing || accepted.fleet ? null : phones.kindOf(accepted.phoneKey);
    if (stored && stored !== kind) return refuse(current, conn, "bad-hello", { reason: "kind" });
    record.key = accepted.phoneKey;
    if (accepted.firstPairing) {
      const verdict = await waitForAllow(current, conn, record, accepted, { identity, kind, awaitAllow, diagnostics, sendFrame, pendingRepeatMs });
      if (verdict === "gone") return;
      if (verdict !== "allowed") return refuse(current, conn, "unknown-phone", NOT_ALLOWED[verdict]);
      try {
        await phones.add(accepted.phoneKey, { kind, name: accepted.name });
      } catch {
        return dropOwn(current, conn, record, true);
      }
    } else if (!accepted.fleet) record.seenName = accepted.name;
    if (current.conns.get(conn) !== record) return;
    openRecord(record, accepted, kind);
    watchIdle(record, idleMs, () => dropOwn(current, conn, record, true));
    diagnostics?.message("out", "hello");
    sendFrame(current, DATA, conn, accepted.reply);
    if (kind === "computer") {
      try {
        record.peer = openPeerChannel({
          streamsAllowed: () => !record.fleet || phones.fleetAccess?.(record.key, kind)?.access === "full",
          openPeer: (carrier) => openPeer({ ...carrier, peerKey: record.key, ...(record.fleet ? { fleet: true } : {}) }),
          deliver: (encoded) => {
            diagnostics?.message("out", "peer");
            sendEncoded(current, conn, record, encoded);
          },
          queued: () => (current.queued?.(conn) ?? 0) + record.sendingBytes,
          budget: current.peerBudget,
          isOpen: () => current.conns.get(conn) === record,
          drop: () => dropOwn(current, conn, record, true),
        });
      } catch {
        return dropOwn(current, conn, record, true);
      }
      if (current.conns.get(conn) !== record) record.peer.close();
    }
  }

  function keysOf(current) {
    const keys = new Set();
    for (const record of current.conns.values()) if (record.state === "open" && record.proven && record.key) keys.add(record.key);
    return [...keys];
  }

  function dropKey(current, key, fleetOnly = false) {
    for (const [conn, record] of Array.from(current.conns)) if (record.key === key && (!fleetOnly || record.fleet)) dropConn(current, conn, true);
  }

  const respond = (current, conn, record, id, status, headers, body, z = false) =>
    sendResponse({ current, conn, record, id, status, headers, body, z, sendMessage, flushBatch, sendFrame, diagnostics });
  const JSON_HEADERS = { "content-type": "application/json" };

  async function forward(current, conn, record, { id, method, path, headers: phoneHeaders }, body) {
    record.inflight += 1;
    try {
      const headers = { [SEALED_HEADER]: SEALED_VALUE, ...(record.key ? { [PHONE_HEADER]: record.key } : {}) };
      for (const [name, value] of Object.entries(phoneHeaders ?? {})) {
        if (typeof value === "string" && !BLOCKED_HEADERS.has(name.toLowerCase())) headers[name] = value;
      }
      if (record.fleet) headers[FLEET_HEADER] = record.key;
      headers.Authorization = `Bearer ${token}`;
      const response = await fetchBridge(bridgeUrl + path, {
        method,
        headers,
        body: method === "POST" && body.length ? body : undefined,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT),
      });
      const bytes = new Uint8Array(await response.arrayBuffer());
      const forwarded = {};
      for (const name of FORWARDED_HEADERS) {
        const value = response.headers.get(name);
        if (value !== null) forwarded[name] = value;
      }
      if (bytes.length > MAX_RESPONSE)
        return respond(current, conn, record, id, 502, JSON_HEADERS, encoder.encode(JSON.stringify({ v: 1, error: { message: "Response too large" } })));
      const compressible = record.deflate && bytes.length >= MIN_DEFLATE && /json|text|xml|javascript|svg/i.test(response.headers.get("content-type") ?? "");
      const forwardedBody = compressible ? await deflateRaw(bytes, { level: 6 }) : bytes;
      respond(current, conn, record, id, response.status, forwarded, forwardedBody, compressible);
    } catch (error) {
      const timedOut = error?.name === "TimeoutError";
      respond(
        current,
        conn,
        record,
        id,
        timedOut ? 504 : 502,
        JSON_HEADERS,
        encoder.encode(JSON.stringify({ v: 1, error: { message: timedOut ? "The computer took too long to answer" : "The computer could not be reached" } })),
      );
    } finally {
      record.inflight -= 1;
      const next = record.queue.shift();
      if (next) {
        clearTimeout(next.expiry);
        record.queuedBytes -= next.body.length;
        if (current.conns.get(conn) === record) void forward(current, conn, record, next.meta, next.body);
      }
    }
  }

  function requestPart(current, conn, record, message) {
    const { id } = message;
    const bytes = message.bytes instanceof Uint8Array ? message.bytes : null;
    if (!Number.isSafeInteger(id) || (!bytes && typeof message.chunk !== "string") || typeof message.more !== "boolean") throw new Error("Bad request part");
    if (record.rejected.has(id)) {
      if (!message.more) record.rejected.delete(id);
      return;
    }
    let upload = record.uploads.get(id);
    if (!upload) {
      if (record.inflight + record.uploads.size + record.queue.length >= MAX_INFLIGHT + MAX_QUEUED)
        return refuseRequest(current, conn, record, message, 429, tooManyRequests);
      if ((message.method !== "GET" && message.method !== "POST") || !routeOk(message.path))
        return refuseRequest(current, conn, record, message, 400, new Uint8Array());
      upload = { size: 0, meta: { id, method: message.method, path: message.path, headers: message.headers } };
      record.uploads.set(id, upload);
    }
    upload.size += bytes ? bytes.length : Math.floor((message.chunk.length * 3) / 4);
    if (upload.size > MAX_UPLOAD) {
      record.assembler.drop(id);
      record.uploads.delete(id);
      return refuseRequest(current, conn, record, message, 413, tooLarge);
    }
    let result;
    try {
      result = record.assembler.add({ t: "res", id, status: 0, headers: {}, ...(bytes ? { bytes } : { chunk: message.chunk }), more: message.more });
    } catch (error) {
      record.assembler.drop(id);
      record.uploads.delete(id);
      throw error;
    }
    if (!result.done) return;
    record.uploads.delete(id);
    if (record.inflight < MAX_INFLIGHT) return void forward(current, conn, record, upload.meta, result.body);
    if (record.queuedBytes + result.body.length > MAX_QUEUED_BYTES) return respond(current, conn, record, id, 429, JSON_HEADERS, tooManyRequests);
    const queued = { meta: upload.meta, body: result.body };
    queued.expiry = setTimeout(() => {
      const at = record.queue.indexOf(queued);
      if (at < 0) return;
      record.queue.splice(at, 1);
      record.queuedBytes -= queued.body.length;
      respond(current, conn, record, id, 429, JSON_HEADERS, tooManyRequests);
    }, queueWaitMs);
    record.queue.push(queued);
    record.queuedBytes += result.body.length;
  }

  function refuseRequest(current, conn, record, message, status, body) {
    if (message.more) {
      if (record.rejected.size >= 64) throw new Error("Too many abandoned uploads");
      record.rejected.add(message.id);
    }
    respond(current, conn, record, message.id, status, JSON_HEADERS, body);
  }

  function liveOpen(current, conn, record, message) {
    const { id } = message;
    const refuseLive = (code) => sendMessage(current, conn, record, { t: "live-close", id, code });
    if (!Number.isSafeInteger(id) || record.lives.has(id) || !routeOk(message.path)) return refuseLive(1008);
    if (record.lives.size >= MAX_LIVE) return refuseLive(1013);
    const live = new WebSocket(bridgeUrl.replace(/^http/, "ws") + message.path, {
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: LIVE_ORIGIN,
        ...(record.fleet ? { [FLEET_HEADER]: record.key, [SEALED_HEADER]: SEALED_VALUE } : {}),
      },
    });
    record.lives.set(id, live);
    live.on("message", (data) => {
      if (record.lives.get(id) === live) sendMessage(current, conn, record, { t: "live", id, data: data.toString() });
    });
    const ended = (code) => {
      if (record.lives.get(id) !== live) return;
      record.lives.delete(id);
      sendMessage(current, conn, record, { t: "live-close", id, code });
    };
    live.on("close", (code) => ended(code));
    live.on("error", () => ended(1011));
  }

  function handleMessage(current, conn, record, message) {
    if (record.fleet && !phones.fleetAccess?.(record.key, record.kind)) return dropOwn(current, conn, record, true);
    if (!message || typeof message !== "object") throw new Error("Not a message");
    if (record.kind === "computer") {
      if (!record.peer) throw new Error("No peer");
      return record.peer.receive(message);
    }
    switch (message.t) {
      case "req":
        requestPart(current, conn, record, message);
        break;
      case "live-open":
        liveOpen(current, conn, record, message);
        break;
      case "live": {
        const live = record.lives.get(message.id);
        if (live && live.readyState === WebSocket.OPEN && typeof message.data === "string") live.send(message.data);
        break;
      }
      case "live-close": {
        const live = record.lives.get(message.id);
        if (live) {
          record.lives.delete(message.id);
          live.close(1000);
        }
        break;
      }
      case "ping":
        sendMessage(current, conn, record, { t: "pong" });
        break;
      default:
        throw new Error("Unknown message");
    }
  }

  function onFrame(current, data) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (bytes.length < 9) return;
    const type = bytes[0];
    const conn = new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(1);
    const payload = bytes.subarray(9);
    if (type === OPEN) {
      const superseded = current.conns.get(conn);
      if (superseded) {
        diagnostics?.anomaly("duplicateOpen");
        current.conns.delete(conn);
        release(superseded);
      }
      const record = connectionRecord();
      current.conns.set(conn, record);
      record.helloTimer = setTimeout(() => {
        if (record.state !== "open") dropOwn(current, conn, record, true);
      }, helloMs);
      return;
    }
    if (type === CLOSE) {
      dropConn(current, conn, false);
      return;
    }
    if (type !== DATA) return;
    const record = current.conns.get(conn);
    if (!record) return void diagnostics?.anomaly("dataNoConn");
    if (record.state === "hello") {
      diagnostics?.message("in", "hello");
      void hello(current, conn, record, payload).catch(() => dropOwn(current, conn, record, true));
      return;
    }
    if (record.state !== "open") {
      diagnostics?.anomaly("dataNotOpen");
      return dropConn(current, conn, true);
    }
    let message;
    try {
      message = decodeFrame(record.channel.openRaw(payload));
    } catch {
      diagnostics?.anomaly("dataUndecryptable");
      return dropConn(current, conn, true);
    }
    markProven(record, phones);
    record.heardAt = Date.now();
    diagnostics?.message("in", record.kind === "computer" ? "peer" : message?.t);
    try {
      handleMessage(current, conn, record, message);
    } catch {
      dropConn(current, conn, true);
    }
  }

  return { onFrame, dropConn, dropKey, keysOf };
}

module.exports = { createPhoneChannels, frame, OPEN, DATA, CLOSE };
