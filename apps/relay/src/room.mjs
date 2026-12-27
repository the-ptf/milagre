import nacl from "tweetnacl";
import { hostIdOf, b64url, fromB64url } from "@milagre/shared/relay-crypto";
import { crowdedOut } from "./limits.mjs";

const MAX_FRAME = 1024 * 1024;
// Phones the Mac answered. Anyone who knows the room id can dial, so the ones still waiting are counted apart and can't use up these places.
export const MAX_PHONES = 16;
export const MAX_UNANSWERED = 64;
export const MAX_PENDING_HOSTS = 64;
export const PENDING_PER_ADDRESS = 2;
export const PROOF_MS = 10_000;
export const UNANSWERED_PER_ADDRESS = 4;
// Phones and paired desktops give up on a handshake after 15 s, so a device the Mac hasn't answered by then is not waiting.
export const ANSWER_MS = 15_000;
export const HELLO_MAX = 16 * 1024;
export const MAX_PARKED = 1024;
const HOST_GONE = { code: 4404, reason: "host-offline" };
const SLOW_DOWN = { code: 4503, reason: "slow-down" };
const TOO_MANY_PHONES = { code: 4429, reason: "too-many-phones" };
const TOO_MANY_PENDING = { code: 4429, reason: "too-many-pending" };
const TOLD_GONE_MAX = 64;
const OPEN = 1,
  DATA = 2,
  CLOSE = 3;
// Webhook frames, all on conn 0 (phones start at 1): HOOK carries a stored delivery to the Mac, HOOK_SET the Mac's full
export const HOOK = 4,
  HOOK_SET = 5,
  HOOK_ACK = 6,
  HOOK_RESULT = 7;

const HOST_OFFLINE = new TextEncoder().encode("host-offline");

export function frame(type, conn, payload = new Uint8Array()) {
  const out = new Uint8Array(9 + payload.length);
  out[0] = type;
  new DataView(out.buffer).setBigUint64(1, conn);
  out.set(payload, 9);
  return out;
}
export function unframe(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return { type: view[0], conn: new DataView(view.buffer, view.byteOffset).getBigUint64(1), payload: view.subarray(9) };
}

const TOO_BIG = Symbol("too-big");
// Brand check that works across realms (`instanceof ArrayBuffer` does not) and cannot be faked by a toStringTag.
const bufferLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, "byteLength").get;
function isArrayBuffer(data) {
  try {
    bufferLength.call(data);
    return true;
  } catch {
    return false;
  }
}
function toBytes(data, max) {
  let bytes;
  if (isArrayBuffer(data)) bytes = new Uint8Array(data);
  else if (ArrayBuffer.isView(data)) bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  else return null;
  return bytes.byteLength > max ? TOO_BIG : bytes;
}

/** Lets go of sockets the room is done with, by closing them (`drop`) or parking them (`park`, see createRoom). */
function createExits(mark) {
  const parked = new Map();
  const note = (socket, state) => {
    try {
      mark(socket, state);
    } catch {
      /* socket already gone */
    }
  };
  const drop = (socket, code, reason) => {
    parked.delete(socket);
    note(socket, null);
    try {
      socket.close(code, reason);
    } catch {
      /* already closed */
    }
  };
  const park = (socket, code, reason, tell = true) => {
    parked.set(socket, { code, reason });
    note(socket, { role: "parked", code, reason });
    if (parked.size > MAX_PARKED) {
      const [oldest, exit] = parked.entries().next().value;
      drop(oldest, exit.code, exit.reason);
    }
    if (!tell) return;
    try {
      socket.send(JSON.stringify({ t: "gone", code, reason }));
    } catch {
      /* already closing */
    }
  };
  const spokeWhileParked = (socket) => {
    const exit = parked.get(socket);
    if (exit) drop(socket, exit.code, exit.reason);
    return !!exit;
  };
  return { note, drop, park, spokeWhileParked, forget: (socket) => parked.delete(socket) };
}

/**
 * One Mac and its phones. Knows nothing about what the frames say.
 *
 * Restorable: the Durable Object can be evicted while every socket stays open, so the room
 * tells `mark(socket, state)` about each socket's role whenever it changes, and a fresh room
 * rebuilds itself from those marks with `restore`. A socket the room closes or forgets is marked
 * null, because a closing socket can still be listed for a while and must not come back as live.
 *   { role: 'pending', challenge, address, since }      a socket still proving it holds the Mac's key
 *   { role: 'host', next: '<decimal>' }                 the proven Mac and the last conn handed out
 *   { role: 'phone', conn, address?, since?, spoke? }   a phone and its connection number; address, since and
 *                                                       spoke (its one frame is used) only until the Mac answers it
 *   { role: 'parked', code, reason }                    a socket the room is done with and has not closed
 *
 * Parking: a Durable Object can't hibernate, and is billed, while a close it started waits on a peer that is already
 * gone, for up to 15 minutes. Cloudflare drops connections without telling the room, so a socket the room is done with
 * may be one of those. The room sends it a `gone` notice instead, which makes a live client close itself, and closes
 * it only if it speaks again.
 */
export function createRoom({ id, nonce = () => crypto.getRandomValues(new Uint8Array(32)), now = Date.now, mark = () => {}, onHostReady, onHostFrame }) {
  let host = null,
    next = 0n;
  const pendings = new Map();
  const phones = new Map();
  const connOf = new Map();
  const unanswered = new Map();
  const toldGone = new Set();
  const { note, drop, park, spokeWhileParked, forget } = createExits(mark);
  const noteHost = () => note(host, { role: "host", next: next.toString() });
  const dropPhones = () => {
    for (const phone of phones.values()) park(phone, 4410, "host-gone");
    phones.clear();
    connOf.clear();
    unanswered.clear();
  };
  const hostGone = () => {
    const old = host;
    host = null;
    dropPhones();
    if (old) drop(old, 1011, "send-failed");
  };
  const toHost = (data) => {
    if (host && !sent(host, data)) hostGone();
  };
  const roomFull = () => pendings.size >= MAX_PENDING_HOSTS;
  const addressFull = (address) => countFrom(pendings.values(), address) >= PENDING_PER_ADDRESS;
  const reclaimPendings = (address) => {
    const at = now();
    for (const [socket, waiting] of pendings) {
      const ownOnly = addressFull(address);
      if (!ownOnly && !roomFull()) return;
      if (at - waiting.since < PROOF_MS || (ownOnly && waiting.address !== address)) continue;
      pendings.delete(socket);
      park(socket, 4408, "no-proof");
    }
  };
  const hostRefusal = (address = "") => {
    reclaimPendings(address);
    const loser = roomFull() && !addressFull(address) ? crowdedOut(pendings, address) : null;
    if (loser) {
      pendings.delete(loser);
      park(loser, SLOW_DOWN.code, SLOW_DOWN.reason);
    }
    return roomFull() || addressFull(address) ? TOO_MANY_PENDING : null;
  };
  const forgetPhone = (conn, socket) => {
    phones.delete(conn);
    connOf.delete(socket);
    unanswered.delete(conn);
    note(socket, null);
  };
  const shut = (conn, socket, code, reason, notice = drop) => {
    forgetPhone(conn, socket);
    notice(socket, code, reason);
    toHost(frame(CLOSE, conn));
  };
  const expireUnanswered = () => {
    const at = now();
    for (const [conn, waiting] of unanswered) {
      if (at - waiting.since < ANSWER_MS) continue;
      shut(conn, phones.get(conn), 4408, "no-answer", park);
    }
  };
  const phonesFull = () => phones.size - unanswered.size >= MAX_PHONES;
  const answered = (conn, phone) => {
    if (unanswered.delete(conn)) note(phone, { role: "phone", conn: conn.toString() });
  };
  const phoneRefusal = (address = "") => {
    expireUnanswered();
    if (!host) return HOST_GONE;
    if (phonesFull()) return TOO_MANY_PHONES;
    if (countFrom(unanswered.values(), address) >= UNANSWERED_PER_ADDRESS) return SLOW_DOWN;
    if (unanswered.size < MAX_UNANSWERED) return null;
    const loser = crowdedOut(unanswered, address);
    if (loser === null) return SLOW_DOWN;
    shut(loser, phones.get(loser), SLOW_DOWN.code, SLOW_DOWN.reason, park);
    return host ? null : HOST_GONE;
  };
  return {
    hostRefusal,
    hostOpened(socket, address = "") {
      const refusal = hostRefusal(address);
      if (refusal) return drop(socket, refusal.code, refusal.reason);
      const challenge = nonce();
      const since = now();
      pendings.set(socket, { challenge, address, since });
      note(socket, { role: "pending", challenge: b64url(challenge), address, since });
      if (!sent(socket, JSON.stringify({ t: "challenge", nonce: b64url(challenge) }))) {
        pendings.delete(socket);
        drop(socket, 1011, "send-failed");
      }
    },
    hostMessage(socket, data) {
      if (spokeWhileParked(socket)) return;
      const waiting = pendings.get(socket);
      if (waiting) {
        pendings.delete(socket);
        if (!proves(id, data, waiting.challenge)) return drop(socket, 4403, "bad-proof");
        if (host) park(host, 4409, "replaced");
        dropPhones();
        host = socket;
        noteHost();
        toHost(JSON.stringify({ t: "ready" }));
        if (host === socket) onHostReady?.();
        return;
      }
      if (socket !== host) return drop(socket, 4409, "replaced");
      const bytes = toBytes(data, MAX_FRAME + 9);
      if (bytes === TOO_BIG) return drop(socket, 1009, "too-big");
      if (!bytes || bytes.byteLength < 9) return drop(socket, 1003, "bad-frame");
      const { type, conn, payload } = unframe(bytes);
      if (conn === 0n) return type === HOOK_SET || type === HOOK_ACK ? onHostFrame?.(type, payload) : undefined;
      const phone = phones.get(conn);
      if (!phone) {
        if (type === DATA && !toldGone.has(conn)) {
          if (toldGone.size >= TOLD_GONE_MAX) toldGone.clear();
          toldGone.add(conn);
          toHost(frame(CLOSE, conn));
        }
        return;
      }
      if (type === DATA) {
        if (unanswered.has(conn) && phonesFull()) return shut(conn, phone, TOO_MANY_PHONES.code, TOO_MANY_PHONES.reason, park);
        if (sent(phone, payload)) return answered(conn, phone);
        shut(conn, phone, 1011, "send-failed");
      } else if (type === CLOSE) {
        forgetPhone(conn, phone);
        if (payload.byteLength === HOST_OFFLINE.byteLength && payload.every((byte, index) => byte === HOST_OFFLINE[index])) drop(phone, 4404, "host-offline");
        else park(phone, 1000, "closed-by-host");
      }
    },
    hostClosed(socket) {
      forget(socket);
      if (pendings.delete(socket)) {
        note(socket, null);
        return;
      }
      if (socket !== host) return;
      host = null;
      note(socket, null);
      dropPhones();
    },
    phoneRefusal,
    sendHost(bytes) {
      if (!host) return false;
      toHost(bytes);
      return host !== null;
    },
    phoneOpened(socket, address = "") {
      const refusal = phoneRefusal(address);
      if (refusal) {
        drop(socket, refusal.code, refusal.reason);
        return null;
      }
      const conn = ++next;
      if (!sent(host, frame(OPEN, conn))) {
        hostGone();
        drop(socket, 4404, "host-offline");
        return null;
      }
      const since = now();
      phones.set(conn, socket);
      connOf.set(socket, conn);
      unanswered.set(conn, { address, since, spoke: false });
      note(socket, { role: "phone", conn: conn.toString(), address, since });
      noteHost();
      return conn;
    },
    phoneMessage(socket, data) {
      if (spokeWhileParked(socket)) return;
      const conn = connOf.get(socket);
      if (conn === undefined || !host) return;
      const bytes = toBytes(data, MAX_FRAME);
      if (bytes === TOO_BIG) return shut(conn, socket, 1009, "too-big");
      if (!bytes) return shut(conn, socket, 1003, "binary-only");
      const waiting = unanswered.get(conn);
      if (waiting) {
        if (waiting.spoke || bytes.byteLength > HELLO_MAX) return shut(conn, socket, 1008, "hello-first");
        waiting.spoke = true;
        note(socket, { role: "phone", conn: conn.toString(), address: waiting.address, since: waiting.since, spoke: true });
      }
      toHost(frame(DATA, conn, bytes));
    },
    phoneClosed(socket) {
      forget(socket);
      const conn = connOf.get(socket);
      if (conn === undefined) return;
      forgetPhone(conn, socket);
      toHost(frame(CLOSE, conn));
    },
    /**
     * Rebuilds a fresh room from the sockets that outlived it and their last marks, in the order
     * the runtime lists them. The last host wins and the last MAX_PENDING_HOSTS pending sockets
     * stay pending; the others were already replaced. A socket the room cannot route is parked,
     * and one already parked stays parked untold.
     */
    restore(entries) {
      const hosts = [],
        waiting = [],
        restored = [];
      for (const { socket, state } of entries) {
        const role = state?.role;
        if (role === "host" && decimal(state.next) !== null) hosts.push({ socket, next: decimal(state.next) });
        else if (role === "pending" && nonceOf(state.challenge)) waiting.push({ socket, challenge: nonceOf(state.challenge), ...attempt(state, now) });
        else if (role === "phone" && decimal(state.conn)) restored.push({ socket, conn: decimal(state.conn), state });
        else if (role === "parked" && exitOf(state)) park(socket, state.code, state.reason, false);
        else park(socket, 1011, "lost-state");
      }
      const kept = hosts.pop();
      const stillPending = waiting.splice(-MAX_PENDING_HOSTS);
      for (const { socket } of [...hosts, ...waiting]) park(socket, 4409, "replaced");
      for (const { socket, challenge, address, since } of stillPending) pendings.set(socket, { challenge, address, since });
      if (!kept) {
        for (const { socket } of restored) park(socket, 4410, "host-gone");
        return;
      }
      host = kept.socket;
      next = kept.next;
      for (const { socket, conn, state } of restored) {
        const twin = phones.get(conn);
        if (twin) {
          connOf.delete(twin);
          park(twin, 1011, "lost-state");
        }
        phones.set(conn, socket);
        connOf.set(socket, conn);
        if (state.since !== undefined) unanswered.set(conn, { ...attempt(state, now), spoke: state.spoke === true });
        if (conn > next) next = conn;
      }
      if (next !== kept.next) noteHost();
    },
  };
}

// A send throws once a socket is closing. Every send is guarded, and a failed one counts as that socket closing.
function sent(socket, data) {
  try {
    socket.send(data);
    return true;
  } catch {
    return false;
  }
}
function proves(id, data, challenge) {
  try {
    if ((typeof data === "string" ? data.length : data.byteLength) > 4096) return false;
    const proof = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data));
    const key = proof?.t === "proof" ? fromB64url(String(proof.key)) : null;
    return !!key && key.length === 32 && hostIdOf(key) === id && nacl.sign.detached.verify(challenge, fromB64url(String(proof.sig)), key);
  } catch {
    return false; /* malformed proof */
  }
}
function countFrom(entries, address) {
  let count = 0;
  for (const entry of entries) if (entry.address === address) count++;
  return count;
}
function attempt(state, now) {
  return {
    address: typeof state.address === "string" && state.address.length <= 64 ? state.address : "",
    since: Number.isFinite(state.since) ? state.since : now(),
  };
}
function decimal(text) {
  if (typeof text !== "string" || !/^\d{1,20}$/.test(text)) return null;
  const value = BigInt(text);
  return value <= 0xffffffffffffffffn ? value : null;
}
function exitOf(state) {
  return Number.isInteger(state.code) && state.code >= 1000 && state.code <= 4999 && typeof state.reason === "string" && state.reason.length <= 40;
}
function nonceOf(text) {
  try {
    const bytes = typeof text === "string" ? fromB64url(text) : null;
    return bytes?.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}
