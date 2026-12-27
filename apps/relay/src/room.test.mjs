import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import nacl from "tweetnacl";
import {
  createRoom,
  frame,
  unframe,
  MAX_PHONES,
  MAX_UNANSWERED,
  MAX_PENDING_HOSTS,
  PENDING_PER_ADDRESS,
  PROOF_MS,
  UNANSWERED_PER_ADDRESS,
  ANSWER_MS,
  HELLO_MAX,
  MAX_PARKED,
} from "./room.mjs";
import { hostIdOf, b64url, fromB64url } from "@milagre/shared/relay-crypto";

function fakeSocket() {
  const s = { sent: [], closed: null };
  s.send = (d) => s.sent.push(d);
  s.close = (code, reason) => {
    s.closed = { code, reason };
  };
  return s;
}
const keys = nacl.sign.keyPair();
const id = hostIdOf(keys.publicKey);
const randomNonce = () => new Uint8Array(32).fill(7);
let addresses = 0;
const anotherAddress = () => `192.0.2.${++addresses}`;
let networks = 0;
const anotherNetwork = () => `10.${++networks >> 8}.${networks & 255}.1`;
function answeredPhone(room, host, address = anotherAddress()) {
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone, address);
  room.hostMessage(host, frame(2, conn, new Uint8Array([2])));
  return phone;
}

const gone = (code, reason) => JSON.stringify({ t: "gone", code, reason });
function assertParked(socket, code, reason, told = true) {
  assert.equal(socket.closed, null);
  if (told) assert.equal(socket.sent.at(-1), gone(code, reason));
  else assert.notEqual(socket.sent.at(-1), gone(code, reason));
}

function connectHost(room) {
  const host = fakeSocket();
  room.hostOpened(host);
  const { nonce } = JSON.parse(host.sent[0]);
  room.hostMessage(host, JSON.stringify({ t: "proof", key: b64url(keys.publicKey), sig: b64url(nacl.sign.detached(fromB64url(nonce), keys.secretKey)) }));
  assert.deepEqual(JSON.parse(host.sent[1]), { t: "ready" });
  return host;
}

test("host must sign the challenge with the key behind its id", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = fakeSocket();
  room.hostOpened(host);
  const other = nacl.sign.keyPair();
  room.hostMessage(host, JSON.stringify({ t: "proof", key: b64url(other.publicKey), sig: b64url(nacl.sign.detached(randomNonce(), other.secretKey)) }));
  assert.equal(host.closed.code, 4403);
});

test("phone frames reach the host tagged with a connection, and back", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone);
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 1, conn, payload: new Uint8Array() });
  room.phoneMessage(phone, new Uint8Array([9, 9]));
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 2, conn, payload: new Uint8Array([9, 9]) });
  room.hostMessage(host, frame(2, conn, new Uint8Array([5])));
  assert.deepEqual(phone.sent.at(-1), new Uint8Array([5]));
});

test("a phone with no host is closed as offline", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const phone = fakeSocket();
  room.phoneOpened(phone);
  assert.equal(phone.closed.code, 4404);
});

test("phones are told the host is gone when it leaves, and closed only if they speak again", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const phone = fakeSocket(),
    silent = fakeSocket();
  room.phoneOpened(phone);
  room.phoneOpened(silent);
  room.hostClosed(host);
  assertParked(phone, 4410, "host-gone");
  assertParked(silent, 4410, "host-gone");
  room.phoneMessage(phone, new Uint8Array([1]));
  assert.deepEqual(phone.closed, { code: 4410, reason: "host-gone" });
  assert.equal(silent.closed, null);
  const next = connectHost(room);
  room.phoneClosed(silent);
  assert.equal(next.sent.length, 2);
});

test("frames over 1 MiB and a 17th phone are refused", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const phones = Array.from({ length: MAX_PHONES }, () => answeredPhone(room, host));
  const extra = fakeSocket();
  room.phoneOpened(extra, anotherAddress());
  assert.equal(extra.closed.code, 4429);
  room.phoneMessage(phones[0], new Uint8Array(1024 * 1024 + 1));
  assert.equal(phones[0].closed.code, 1009);
});

test("a malformed proof closes the host instead of throwing", () => {
  for (const proof of [{ t: "proof", key: "!!", sig: "x" }, { t: "proof", key: b64url(keys.publicKey), sig: "***" }, { t: "proof" }, "not json"]) {
    const room = createRoom({ id, nonce: randomNonce });
    const host = fakeSocket();
    room.hostOpened(host);
    room.hostMessage(host, typeof proof === "string" ? proof : JSON.stringify(proof));
    assert.equal(host.closed.code, 4403);
  }
});

function proofFor(socket, signer) {
  const { nonce } = JSON.parse(socket.sent[0]);
  return JSON.stringify({ t: "proof", key: b64url(signer.publicKey), sig: b64url(nacl.sign.detached(fromB64url(nonce), signer.secretKey)) });
}

test("an impostor connecting while the real host is ready is refused and disturbs nothing", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone);
  const impostor = fakeSocket();
  room.hostOpened(impostor);
  assert.equal(host.closed, null);
  assert.equal(phone.closed, null);
  room.hostMessage(impostor, proofFor(impostor, nacl.sign.keyPair()));
  assert.equal(impostor.closed.code, 4403);
  assert.equal(host.closed, null);
  assert.equal(phone.closed, null);
  room.phoneMessage(phone, new Uint8Array([1]));
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 2, conn, payload: new Uint8Array([1]) });
  room.hostMessage(host, frame(2, conn, new Uint8Array([2])));
  assert.deepEqual(phone.sent.at(-1), new Uint8Array([2]));
});

test("a proven second host closes the first host and its phones", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const first = connectHost(room);
  const phone = fakeSocket();
  room.phoneOpened(phone);
  const second = connectHost(room);
  assertParked(first, 4409, "replaced");
  assertParked(phone, 4410, "host-gone");
  room.hostClosed(first);
  const later = fakeSocket();
  assert.notEqual(room.phoneOpened(later), null);
  assert.equal(unframe(second.sent.at(-1)).type, 1);
});

test("a replaced host that speaks again is closed as replaced and reaches no phone", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const first = connectHost(room);
  const second = connectHost(room);
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone);
  room.hostMessage(first, frame(2, conn, new Uint8Array([1])));
  assert.deepEqual(first.closed, { code: 4409, reason: "replaced" });
  assert.equal(phone.sent.length, 0);
  assert.equal(second.closed, null);
});

test("a pending host that never proves does not block the current host, and phones cannot use it", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const idle = fakeSocket();
  room.hostOpened(idle);
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone);
  assert.notEqual(conn, null);
  room.hostMessage(host, frame(2, conn, new Uint8Array([3])));
  assert.deepEqual(phone.sent.at(-1), new Uint8Array([3]));
  assert.equal(idle.sent.length, 1);
  room.hostClosed(idle);
  assert.equal(host.closed, null);
});

test("a newer unproven host leaves an older pending one alone, and whichever proves becomes the host", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const older = fakeSocket(),
    newer = fakeSocket();
  room.hostOpened(older, "198.51.100.1");
  room.hostOpened(newer, "203.0.113.9");
  assert.equal(older.closed, null);
  assert.equal(older.sent.length, 1);
  room.hostMessage(older, proofFor(older, keys));
  assert.deepEqual(JSON.parse(older.sent[1]), { t: "ready" });
  room.hostMessage(newer, proofFor(newer, nacl.sign.keyPair()));
  assert.equal(newer.closed.code, 4403);
  assert.equal(older.closed, null);
  assert.equal(room.phoneOpened(fakeSocket()) !== null, true);
});

test("a pending host cannot carry phone frames before it proves", () => {
  const room = createRoom({ id, nonce: randomNonce });
  connectHost(room);
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone);
  const impostor = fakeSocket();
  room.hostOpened(impostor);
  room.hostMessage(impostor, frame(2, conn, new Uint8Array([6])));
  assert.equal(impostor.closed.code, 4403);
  assert.equal(phone.sent.length, 0);
});

test("with no proven host, a phone is offline even while a host is pending", () => {
  const room = createRoom({ id, nonce: randomNonce });
  room.hostOpened(fakeSocket());
  const phone = fakeSocket();
  room.phoneOpened(phone);
  assert.equal(phone.closed.code, 4404);
});

test("a phone text frame closes that phone with 1003, forwards nothing and tells the host at once", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone);
  const before = host.sent.length;
  room.phoneMessage(phone, "hello");
  assert.equal(phone.closed.code, 1003);
  assert.deepEqual(host.sent.slice(before).map(unframe), [{ type: 3, conn, payload: new Uint8Array() }]);
});

test("a numeric text frame from a phone is refused without allocating", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const phone = fakeSocket();
  room.phoneOpened(phone);
  const before = host.sent.length;
  const buffers = process.memoryUsage().arrayBuffers;
  room.phoneMessage(phone, "200000000");
  assert.ok(process.memoryUsage().arrayBuffers - buffers < 1024 * 1024);
  assert.equal(phone.closed.code, 1003);
  assert.deepEqual(
    host.sent.slice(before).map((bytes) => unframe(bytes).type),
    [3],
  );
  const small = fakeSocket();
  room.phoneOpened(small);
  const sentBefore = host.sent.length;
  room.phoneMessage(small, "5");
  assert.equal(small.closed.code, 1003);
  assert.deepEqual(
    host.sent.slice(sentBefore).map((bytes) => unframe(bytes).type),
    [3],
  );
});

test("a ready host sending a frame under 9 bytes or a text frame is closed with 1003", () => {
  for (const bad of [new Uint8Array(8), new Uint8Array(), "text", "300000000"]) {
    const room = createRoom({ id, nonce: randomNonce });
    const host = connectHost(room);
    const phone = fakeSocket();
    room.phoneOpened(phone);
    assert.doesNotThrow(() => room.hostMessage(host, bad));
    assert.equal(host.closed.code, 1003);
    assert.equal(phone.sent.length, 0);
  }
});

test("ArrayBuffer frames from the socket layer are forwarded", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone);
  room.phoneMessage(phone, new Uint8Array([4, 2]).buffer);
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 2, conn, payload: new Uint8Array([4, 2]) });
  room.hostMessage(host, frame(2, conn, new Uint8Array([8])).buffer);
  assert.deepEqual(phone.sent.at(-1), new Uint8Array([8]));
});

test("binary from another realm (an ArrayBuffer or view that fails instanceof) is forwarded", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone);
  room.hostMessage(host, frame(2, conn, new Uint8Array([2])));
  const foreign = vm.runInNewContext("new Uint8Array([6, 7, 8])");
  assert.equal(foreign.buffer instanceof ArrayBuffer, false);
  room.phoneMessage(phone, foreign.buffer);
  assert.equal(phone.closed, null);
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 2, conn, payload: new Uint8Array([6, 7, 8]) });
  room.phoneMessage(phone, foreign);
  assert.equal(phone.closed, null);
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 2, conn, payload: new Uint8Array([6, 7, 8]) });
  const hostFrame = vm.runInNewContext("new Uint8Array(10)");
  hostFrame[0] = 2;
  new DataView(hostFrame.buffer).setBigUint64(1, conn);
  hostFrame[9] = 5;
  room.hostMessage(host, hostFrame.buffer);
  assert.equal(host.closed, null);
  assert.deepEqual(phone.sent.at(-1), new Uint8Array([5]));
});

test("look-alikes of an ArrayBuffer are still refused", () => {
  const room = createRoom({ id, nonce: randomNonce });
  connectHost(room);
  for (const fake of [
    { byteLength: 200000000 },
    { byteLength: 4, [Symbol.toStringTag]: "ArrayBuffer" },
    200000000,
    null,
    undefined,
    new Blob([new Uint8Array(4)]),
  ]) {
    const phone = fakeSocket();
    room.phoneOpened(phone);
    room.phoneMessage(phone, fake);
    assert.equal(phone.closed?.code, 1003, String(fake));
  }
});

test("a host whose send throws while a phone opens is dropped, and the phone takes no slot", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  host.send = () => {
    throw new Error("socket is closing");
  };
  const phone = fakeSocket();
  let conn;
  assert.doesNotThrow(() => {
    conn = room.phoneOpened(phone);
  });
  assert.equal(conn, null);
  assert.equal(phone.closed.code, 4404);
  assert.ok(host.closed, "the broken host is closed");
  // The broken host no longer counts: a phone message goes nowhere and the next phone is offline.
  assert.doesNotThrow(() => room.phoneMessage(phone, new Uint8Array([1])));
  const late = fakeSocket();
  assert.equal(room.phoneOpened(late), null);
  assert.equal(late.closed.code, 4404);
  // A new host gets all 16 slots.
  const next = connectHost(room);
  const phones = Array.from({ length: MAX_PHONES }, () => fakeSocket());
  for (const each of phones) assert.notEqual(room.phoneOpened(each, anotherAddress()), null);
  assert.equal(phones.filter((each) => each.closed).length, 0);
  assert.equal(next.closed, null);
});

test("a phone whose send throws is cleaned up, the host is told, and its slot is free again", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const phones = Array.from({ length: MAX_PHONES }, () => fakeSocket());
  const conns = phones.map((phone) => room.phoneOpened(phone, anotherAddress()));
  const broken = phones[3];
  broken.send = () => {
    throw new Error("socket is closing");
  };
  assert.doesNotThrow(() => room.hostMessage(host, frame(2, conns[3], new Uint8Array([5]))));
  assert.ok(broken.closed, "the broken phone is closed");
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 3, conn: conns[3], payload: new Uint8Array() });
  const before = host.sent.length;
  room.phoneMessage(broken, new Uint8Array([1]));
  room.phoneClosed(broken);
  assert.equal(host.sent.length, before);
  const extra = fakeSocket();
  assert.notEqual(room.phoneOpened(extra), null);
  assert.equal(extra.closed, null);
  assert.equal(host.closed, null);
});

test("closing twice (an error then a close) is the same as closing once", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const phone = fakeSocket();
  room.phoneOpened(phone);
  const before = host.sent.length;
  room.phoneClosed(phone);
  room.phoneClosed(phone);
  assert.equal(host.sent.length, before + 1);
  room.hostClosed(host);
  assert.doesNotThrow(() => room.hostClosed(host));
  const next = connectHost(room);
  assert.notEqual(room.phoneOpened(fakeSocket()), null);
  assert.equal(next.closed, null);
});

// Restore: the Durable Object can be evicted while sockets stay open. The room marks each socket's
// role on it (the worker stores that as the socket's attachment) and a fresh room rebuilds from those marks.

/** A room whose marks are kept the way serializeAttachment keeps them: a structured clone, last write wins. */
function markedRoom(nonce = randomNonce, now = () => 1000) {
  const marks = new Map();
  const room = createRoom({ id, nonce, now, mark: (socket, state) => marks.set(socket, structuredClone(state)) });
  return { room, marks };
}
/** Simulates eviction: a brand-new room built only from the sockets and their last marks, in the order given. */
function revive(marks, sockets, nonce = () => new Uint8Array(32).fill(9)) {
  const next = markedRoom(nonce);
  next.room.restore(sockets.map((socket) => ({ socket, state: marks.has(socket) ? marks.get(socket) : null })));
  return next;
}

test("the room marks each socket with its role and state", () => {
  const { room, marks } = markedRoom();
  const host = fakeSocket();
  room.hostOpened(host, "198.51.100.1");
  assert.deepEqual(marks.get(host), { role: "pending", challenge: b64url(randomNonce()), address: "198.51.100.1", since: 1000 });
  room.hostMessage(host, proofFor(host, keys));
  assert.deepEqual(marks.get(host), { role: "host", next: "0" });
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone, "203.0.113.9");
  assert.deepEqual(marks.get(phone), { role: "phone", conn: String(conn), address: "203.0.113.9", since: 1000 });
  assert.deepEqual(marks.get(host), { role: "host", next: String(conn) });
  room.hostMessage(host, frame(2, conn, new Uint8Array([2])));
  assert.deepEqual(marks.get(phone), { role: "phone", conn: String(conn) });
  room.phoneClosed(phone);
  assert.equal(marks.get(phone), null);
});

test("a restored ready host and its phones keep talking, new phones get fresh conns, and CLOSE still works", () => {
  const { room, marks } = markedRoom();
  const host = connectHost(room);
  const first = fakeSocket(),
    second = fakeSocket();
  const a = room.phoneOpened(first),
    b = room.phoneOpened(second);
  const { room: revived, marks: after } = revive(marks, [host, first, second]);
  for (const socket of [host, first, second]) assert.equal(socket.closed, null);

  revived.phoneMessage(first, new Uint8Array([1, 2]));
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 2, conn: a, payload: new Uint8Array([1, 2]) });
  revived.hostMessage(host, frame(2, b, new Uint8Array([7])));
  assert.deepEqual(second.sent.at(-1), new Uint8Array([7]));

  const third = fakeSocket();
  const c = revived.phoneOpened(third);
  assert.ok(c > a && c > b, `conn ${c} is newer than ${a} and ${b}`);
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 1, conn: c, payload: new Uint8Array() });
  assert.deepEqual(after.get(host), { role: "host", next: String(c) });

  revived.hostMessage(host, frame(3, a));
  assertParked(first, 1000, "closed-by-host");
  revived.phoneClosed(second);
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 3, conn: b, payload: new Uint8Array() });
  assert.equal(host.closed, null);
});

test("a restored phone conn above the host mark still moves the counter past it", () => {
  const { room, marks } = markedRoom();
  const host = connectHost(room);
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone);
  marks.set(host, { role: "host", next: "0" }); // a stale counter must not hand out a conn that is in use
  const { room: revived } = revive(marks, [host, phone]);
  const later = fakeSocket();
  assert.ok(revived.phoneOpened(later) > conn);
});

test("a restored pending host proves against its original challenge and then replaces the old host", () => {
  const { room, marks } = markedRoom(() => new Uint8Array(32).fill(3));
  const old = connectHost(room);
  const phone = fakeSocket();
  room.phoneOpened(phone);
  const newcomer = fakeSocket();
  room.hostOpened(newcomer);
  const { room: revived, marks: after } = revive(marks, [old, phone, newcomer]); // the new room would issue a different nonce
  assert.equal(old.closed, null);
  assert.equal(newcomer.closed, null);
  revived.hostMessage(newcomer, proofFor(newcomer, keys));
  assert.deepEqual(JSON.parse(newcomer.sent.at(-1)), { t: "ready" });
  assertParked(old, 4409, "replaced");
  assertParked(phone, 4410, "host-gone");
  assert.deepEqual(after.get(old), { role: "parked", code: 4409, reason: "replaced" });
  assert.equal(after.get(newcomer).role, "host");
  assert.notEqual(revived.phoneOpened(fakeSocket()), null);
});

test("a restored pending host with a bad proof is still refused and the restored host is untouched", () => {
  const { room, marks } = markedRoom();
  const host = connectHost(room);
  const impostor = fakeSocket();
  room.hostOpened(impostor);
  const { room: revived } = revive(marks, [host, impostor]);
  revived.hostMessage(impostor, proofFor(impostor, nacl.sign.keyPair()));
  assert.equal(impostor.closed.code, 4403);
  assert.equal(host.closed, null);
});

test("sockets restored with no state or an unknown one are parked as lost-state", () => {
  const { room } = markedRoom();
  const bare = fakeSocket(),
    unknown = fakeSocket(),
    badConn = fakeSocket(),
    badChallenge = fakeSocket();
  room.restore([
    { socket: bare, state: null },
    { socket: unknown, state: { role: "admin" } },
    { socket: badConn, state: { role: "phone", conn: "x" } },
    { socket: badChallenge, state: { role: "pending", challenge: "short" } },
  ]);
  for (const socket of [bare, unknown, badConn, badChallenge]) assertParked(socket, 1011, "lost-state");
  room.phoneMessage(bare, new Uint8Array([1]));
  assert.deepEqual(bare.closed, { code: 1011, reason: "lost-state" });
});

test("a parked socket stays parked across a restore without being told twice, and keeps its close code", () => {
  const { room, marks } = markedRoom();
  const first = connectHost(room);
  const phone = fakeSocket();
  room.phoneOpened(phone);
  const second = connectHost(room);
  const told = [first.sent.length, phone.sent.length];
  const { room: revived } = revive(marks, [first, phone, second]);
  assert.deepEqual([first.sent.length, phone.sent.length], told);
  assert.equal(first.closed, null);
  assert.equal(phone.closed, null);
  revived.hostMessage(first, new Uint8Array(9));
  revived.phoneMessage(phone, new Uint8Array([1]));
  assert.deepEqual(first.closed, { code: 4409, reason: "replaced" });
  assert.deepEqual(phone.closed, { code: 4410, reason: "host-gone" });
  assert.equal(second.closed, null);
});

test("with two restored hosts the last listed one is kept and the other is replaced", () => {
  const one = markedRoom(),
    two = markedRoom();
  const first = connectHost(one.room),
    second = connectHost(two.room);
  const marks = new Map([
    [first, one.marks.get(first)],
    [second, two.marks.get(second)],
  ]);
  const { room: revived } = revive(marks, [first, second]);
  assertParked(first, 4409, "replaced");
  assert.equal(second.closed, null);
  const phone = fakeSocket();
  const conn = revived.phoneOpened(phone);
  assert.deepEqual(unframe(second.sent.at(-1)), { type: 1, conn, payload: new Uint8Array() });
  revived.hostMessage(first, frame(2, conn, new Uint8Array([1])));
  assert.equal(phone.sent.length, 0);
});

test("restored pending hosts all stay pending, and either can prove", () => {
  const one = markedRoom(),
    two = markedRoom();
  const older = fakeSocket(),
    newer = fakeSocket();
  one.room.hostOpened(older);
  two.room.hostOpened(newer);
  const marks = new Map([
    [older, one.marks.get(older)],
    [newer, two.marks.get(newer)],
  ]);
  const { room: revived } = revive(marks, [older, newer]);
  assert.equal(older.closed, null);
  assert.equal(older.sent.length, 1);
  revived.hostMessage(older, proofFor(older, keys));
  assert.deepEqual(JSON.parse(older.sent.at(-1)), { t: "ready" });
  revived.hostMessage(newer, proofFor(newer, keys));
  assert.deepEqual(JSON.parse(newer.sent.at(-1)), { t: "ready" });
  assertParked(older, 4409, "replaced");
});

test("phones restored without a host are parked as host-gone, even with a host pending", () => {
  const { room, marks } = markedRoom();
  const host = connectHost(room);
  const phone = fakeSocket(),
    other = fakeSocket();
  room.phoneOpened(phone);
  room.phoneOpened(other);
  const pending = fakeSocket();
  room.hostOpened(pending);
  revive(marks, [phone]);
  assertParked(phone, 4410, "host-gone");
  revive(marks, [pending, other]);
  assertParked(other, 4410, "host-gone");
  assert.equal(pending.closed, null);
  assert.equal(host.closed, null);
});

test("a socket the room already closed is not restored as live, even if it is still listed while closing", () => {
  const { room, marks } = markedRoom();
  const first = connectHost(room);
  const phone = fakeSocket();
  room.phoneOpened(phone);
  const second = connectHost(room);
  room.hostMessage(first, new Uint8Array(9));
  room.phoneMessage(phone, new Uint8Array([1]));
  assert.equal(first.closed.code, 4409);
  assert.equal(phone.closed.code, 4410);
  first.closed = null;
  phone.closed = null; // still CLOSING, so getWebSockets() may list them
  const { room: revived } = revive(marks, [second, first, phone]);
  assertParked(first, 1011, "lost-state");
  assertParked(phone, 1011, "lost-state");
  assert.equal(second.closed, null);
  const late = fakeSocket();
  const conn = revived.phoneOpened(late);
  assert.deepEqual(unframe(second.sent.at(-1)), { type: 1, conn, payload: new Uint8Array() });
});

test("phoneRefusal says why a phone would be turned away, so the worker can refuse it before accepting", () => {
  const room = createRoom({ id, nonce: randomNonce });
  assert.deepEqual(room.phoneRefusal(), { code: 4404, reason: "host-offline" });
  room.hostOpened(fakeSocket());
  assert.deepEqual(room.phoneRefusal(), { code: 4404, reason: "host-offline" });
  const host = connectHost(room);
  assert.equal(room.phoneRefusal(), null);
  const before = host.sent.length;
  for (let i = 0; i < MAX_PHONES; i++) answeredPhone(room, host);
  assert.deepEqual(room.phoneRefusal(), { code: 4429, reason: "too-many-phones" });
  assert.equal(host.sent.length, before + MAX_PHONES, "asking sends nothing");
});

test("restore re-marks the host when restored conns move the counter past its mark", () => {
  const { room, marks } = markedRoom();
  const host = connectHost(room);
  const phones = [fakeSocket(), fakeSocket()];
  const conns = phones.map((phone) => room.phoneOpened(phone));
  marks.set(host, { role: "host", next: "0" }); // a mark that fell behind
  const { marks: after } = revive(marks, [host, ...phones]);
  assert.deepEqual(after.get(host), { role: "host", next: String(conns[1]) });
  const untouched = revive(new Map([[host, { role: "host", next: "5" }]]), [host]);
  assert.equal(untouched.marks.has(host), false, "a mark that is already right is not rewritten");
});

test("a CLOSE that says host-offline closes the phone as if no Mac were there; any other CLOSE parks it as closed-by-host", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone);
  room.hostMessage(host, frame(3, conn, new TextEncoder().encode("host-offline")));
  assert.deepEqual(phone.closed, { code: 4404, reason: "host-offline" });
  const other = fakeSocket();
  const next = room.phoneOpened(other);
  room.hostMessage(host, frame(3, next, new TextEncoder().encode("anything else")));
  assertParked(other, 1000, "closed-by-host");
  const before = host.sent.length;
  room.phoneMessage(other, new Uint8Array([1]));
  assert.deepEqual(other.closed, { code: 1000, reason: "closed-by-host" });
  assert.equal(host.sent.length, before, "nothing from a parked phone reaches the Mac");
});

test("DATA for a conn the room no longer holds is answered with one CLOSE, so the Mac stops a stream whose phone is gone", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone);
  room.phoneClosed(phone);
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 3, conn, payload: new Uint8Array() });
  // The Mac missed that CLOSE (or its stream was already in flight) and keeps sending.
  const before = host.sent.length;
  room.hostMessage(host, frame(2, conn, new Uint8Array([1])));
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 3, conn, payload: new Uint8Array() });
  room.hostMessage(host, frame(2, conn, new Uint8Array([2])));
  room.hostMessage(host, frame(3, conn));
  assert.equal(host.sent.length, before + 1, "told once, and a CLOSE for it is not answered");
  // A conn the room never opened (the room was rebuilt without it) is told too.
  room.hostMessage(host, frame(2, 999n, new Uint8Array([2])));
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 3, conn: 999n, payload: new Uint8Array() });
  // A live phone's frames still go through.
  const other = fakeSocket();
  const next = room.phoneOpened(other);
  room.hostMessage(host, frame(2, next, new Uint8Array([5])));
  assert.deepEqual(other.sent.at(-1), new Uint8Array([5]));
});

function clockedRoom() {
  const clock = { at: 0 };
  return { clock, room: createRoom({ id, nonce: randomNonce, now: () => clock.at }) };
}

test("strangers dialing in as the host while the computer proves its key can't knock out its handshake", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const real = fakeSocket();
  room.hostOpened(real, "198.51.100.1");
  const strangers = Array.from({ length: 5 }, fakeSocket);
  for (const stranger of strangers) room.hostOpened(stranger, "203.0.113.9");
  assert.equal(real.closed, null);
  assert.equal(real.sent.length, 1, "the computer is told nothing but its challenge");
  room.hostMessage(real, proofFor(real, keys));
  assert.deepEqual(JSON.parse(real.sent[1]), { t: "ready" });
  assert.deepEqual(
    strangers.map((stranger) => stranger.closed?.code ?? null),
    [null, null, 4429, 4429, 4429],
  );
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone);
  assert.deepEqual(unframe(real.sent.at(-1)), { type: 1, conn, payload: new Uint8Array() });
});

test("unproven hosts are bounded per address and per room, and turned away before they are accepted", () => {
  const { clock, room } = clockedRoom();
  room.hostOpened(fakeSocket(), "203.0.113.1");
  room.hostOpened(fakeSocket(), "203.0.113.1");
  assert.equal(PENDING_PER_ADDRESS, 2);
  assert.deepEqual(room.hostRefusal("203.0.113.1"), { code: 4429, reason: "too-many-pending" });
  assert.equal(room.hostRefusal("198.51.100.1"), null);
  room.hostOpened(fakeSocket(), "198.51.100.9");
  for (let i = 3; i < MAX_PENDING_HOSTS; i++) room.hostOpened(fakeSocket(), anotherNetwork());
  assert.deepEqual(room.hostRefusal("198.51.100.1"), { code: 4429, reason: "too-many-pending" });
  const late = fakeSocket();
  room.hostOpened(late, "198.51.100.1");
  assert.deepEqual(late.closed, { code: 4429, reason: "too-many-pending" });
  assert.equal(late.sent.length, 0);
  clock.at = PROOF_MS;
  const real = fakeSocket();
  room.hostOpened(real, "198.51.100.1");
  assert.equal(real.closed, null);
  room.hostMessage(real, proofFor(real, keys));
  assert.deepEqual(JSON.parse(real.sent[1]), { t: "ready" });
});

test("an unproven host past its time keeps its place while the room has space, so a slow but valid proof still counts", () => {
  const { clock, room } = clockedRoom();
  const slow = fakeSocket();
  room.hostOpened(slow, "198.51.100.1");
  clock.at = PROOF_MS + 1;
  room.hostOpened(fakeSocket(), "203.0.113.1");
  assert.equal(room.hostRefusal("198.51.100.1"), null);
  assert.equal(slow.sent.length, 1, "the computer is told nothing but its challenge");
  room.hostMessage(slow, proofFor(slow, keys));
  assert.deepEqual(JSON.parse(slow.sent[1]), { t: "ready" });
  assert.equal(slow.closed, null);
});

test("an unproven host past its time is parked only when its address or the room needs the place, oldest first", () => {
  const { clock, room } = clockedRoom();
  const elsewhere = fakeSocket(),
    oldest = fakeSocket(),
    older = fakeSocket();
  room.hostOpened(elsewhere, "198.51.100.1");
  room.hostOpened(oldest, "203.0.113.1");
  clock.at = 1;
  room.hostOpened(older, "203.0.113.1");
  clock.at = PROOF_MS + 1;
  assert.equal(room.hostRefusal("203.0.113.1"), null);
  assertParked(oldest, 4408, "no-proof");
  assert.equal(older.sent.length, 1);
  assert.equal(elsewhere.sent.length, 1, "another address's attempt keeps its place");
  room.hostMessage(oldest, proofFor(oldest, keys));
  assert.deepEqual(oldest.closed, { code: 4408, reason: "no-proof" });

  for (let i = 2; i < MAX_PENDING_HOSTS; i++) room.hostOpened(fakeSocket(), anotherAddress());
  const newcomer = fakeSocket();
  room.hostOpened(newcomer, anotherAddress());
  assert.equal(newcomer.closed, null);
  assert.equal(JSON.parse(newcomer.sent[0]).t, "challenge");
  assertParked(elsewhere, 4408, "no-proof");
  assert.equal(older.sent.length, 1, "one place was enough, so the next oldest keeps its own");
  room.hostMessage(older, proofFor(older, keys));
  assert.deepEqual(JSON.parse(older.sent[1]), { t: "ready" });
});

test("a phone the host hasn't answered within the deadline gives its slot to the next phone, and the host is told", () => {
  const { clock, room } = clockedRoom();
  const host = connectHost(room);
  const silent = [];
  const answered = Array.from({ length: MAX_PHONES / 2 }, () => answeredPhone(room, host));
  for (let i = 0; i < MAX_UNANSWERED; i++) {
    const phone = fakeSocket();
    silent.push({ phone, conn: room.phoneOpened(phone, anotherNetwork()) });
  }
  assert.deepEqual(room.phoneRefusal(anotherNetwork()), { code: 4503, reason: "slow-down" });
  clock.at = ANSWER_MS - 1;
  assert.deepEqual(room.phoneRefusal(anotherNetwork()), { code: 4503, reason: "slow-down" });
  clock.at = ANSWER_MS;
  const before = host.sent.length;
  const next = fakeSocket();
  assert.notEqual(room.phoneOpened(next, anotherAddress()), null);
  for (const { phone } of silent) assertParked(phone, 4408, "no-answer");
  for (const phone of answered) assert.equal(phone.sent.at(-1).constructor, Uint8Array);
  assert.deepEqual(
    host.sent.slice(before, before + silent.length).map(unframe),
    silent.map(({ conn }) => ({ type: 3, conn, payload: new Uint8Array() })),
  );
});

test("one address can hold only a few unanswered phones, and an answer frees its place", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const conns = [];
  for (let i = 0; i < UNANSWERED_PER_ADDRESS; i++) conns.push(room.phoneOpened(fakeSocket(), "203.0.113.9"));
  assert.deepEqual(room.phoneRefusal("203.0.113.9"), { code: 4503, reason: "slow-down" });
  const refused = fakeSocket();
  assert.equal(room.phoneOpened(refused, "203.0.113.9"), null);
  assert.deepEqual(refused.closed, { code: 4503, reason: "slow-down" });
  assert.notEqual(room.phoneOpened(fakeSocket(), "198.51.100.1"), null);
  room.hostMessage(host, frame(2, conns[0], new Uint8Array([2])));
  assert.equal(room.phoneRefusal("203.0.113.9"), null);
});

test("before the host answers, a phone may send one hello-sized frame; after, it sends freely", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const chatty = fakeSocket();
  const conn = room.phoneOpened(chatty);
  room.phoneMessage(chatty, new Uint8Array(HELLO_MAX));
  assert.deepEqual(unframe(host.sent.at(-1)).type, 2);
  const before = host.sent.length;
  room.phoneMessage(chatty, new Uint8Array([1]));
  assert.deepEqual(chatty.closed, { code: 1008, reason: "hello-first" });
  assert.deepEqual(host.sent.slice(before).map(unframe), [{ type: 3, conn, payload: new Uint8Array() }]);

  const big = fakeSocket();
  const bigConn = room.phoneOpened(big);
  room.phoneMessage(big, new Uint8Array(HELLO_MAX + 1));
  assert.deepEqual(big.closed, { code: 1008, reason: "hello-first" });
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 3, conn: bigConn, payload: new Uint8Array() });

  const phone = fakeSocket();
  const ok = room.phoneOpened(phone);
  room.phoneMessage(phone, new Uint8Array([1]));
  room.hostMessage(host, frame(2, ok, new Uint8Array([2])));
  for (let i = 0; i < 3; i++) room.phoneMessage(phone, new Uint8Array(HELLO_MAX + 1));
  assert.equal(phone.closed, null);
  assert.deepEqual(unframe(host.sent.at(-1)).payload.byteLength, HELLO_MAX + 1);
});

test("a restored phone the host never answered still runs out of time, and a restored answered one doesn't", () => {
  const clock = { at: 0 };
  const { room, marks } = markedRoom(randomNonce, () => clock.at);
  const host = connectHost(room);
  const silent = fakeSocket(),
    answered = fakeSocket();
  room.phoneOpened(silent, "203.0.113.9");
  const conn = room.phoneOpened(answered, "198.51.100.1");
  room.hostMessage(host, frame(2, conn, new Uint8Array([2])));
  const revived = createRoom({ id, nonce: randomNonce, now: () => clock.at });
  revived.restore([host, silent, answered].map((socket) => ({ socket, state: marks.get(socket) })));
  clock.at = ANSWER_MS;
  assert.equal(revived.phoneRefusal("192.0.2.200"), null);
  assertParked(silent, 4408, "no-answer");
  assert.equal(answered.closed, null);
  assert.equal(answered.sent.length, 1);
});

test("restore keeps at most MAX_PENDING_HOSTS unproven hosts", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const sockets = Array.from({ length: MAX_PENDING_HOSTS + 2 }, fakeSocket);
  room.restore(sockets.map((socket) => ({ socket, state: { role: "pending", challenge: b64url(randomNonce()), address: "", since: 0 } })));
  assertParked(sockets[0], 4409, "replaced");
  assertParked(sockets[1], 4409, "replaced");
  room.hostMessage(sockets.at(-1), proofFor({ sent: [JSON.stringify({ nonce: b64url(randomNonce()) })] }, keys));
  assert.deepEqual(JSON.parse(sockets.at(-1).sent.at(-1)), { t: "ready" });
});

test("past MAX_PARKED parked sockets, the oldest is closed so strangers can't pile sockets onto a room", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const sockets = Array.from({ length: MAX_PARKED + 1 }, fakeSocket);
  room.restore(sockets.map((socket) => ({ socket, state: null })));
  assert.deepEqual(sockets[0].closed, { code: 1011, reason: "lost-state" });
  for (const socket of sockets.slice(1)) assert.equal(socket.closed, null);
});

test("a device that sent its one frame before the computer answered can't send another after the room is restored", () => {
  const { room, marks } = markedRoom();
  const host = connectHost(room);
  const chatty = fakeSocket(),
    quiet = fakeSocket();
  const conn = room.phoneOpened(chatty);
  const quietConn = room.phoneOpened(quiet);
  room.phoneMessage(chatty, new Uint8Array([1]));
  const { room: revived } = revive(marks, [host, chatty, quiet]);
  const before = host.sent.length;
  revived.phoneMessage(chatty, new Uint8Array([2]));
  assert.deepEqual(chatty.closed, { code: 1008, reason: "hello-first" });
  assert.deepEqual(host.sent.slice(before).map(unframe), [{ type: 3, conn, payload: new Uint8Array() }]);
  revived.phoneMessage(quiet, new Uint8Array([3]));
  assert.deepEqual(unframe(host.sent.at(-1)), { type: 2, conn: quietConn, payload: new Uint8Array([3]) });
  assert.equal(quiet.closed, null);
});

test("strangers from many addresses can't keep a paired phone out, and each one that loses its place is told", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const strangers = [];
  for (let subnet = 0; strangers.length < MAX_UNANSWERED; subnet++)
    for (let i = 0; i < UNANSWERED_PER_ADDRESS; i++) {
      const stranger = fakeSocket();
      strangers.push({ stranger, conn: room.phoneOpened(stranger, `2001:db8:1:${subnet.toString(16)}::/64`) });
    }
  const phone = fakeSocket();
  const conn = room.phoneOpened(phone, "198.51.100.1");
  assert.notEqual(conn, null);
  assertParked(strangers[0].stranger, 4503, "slow-down");
  assert.deepEqual(host.sent.slice(-2).map(unframe), [
    { type: 3, conn: strangers[0].conn, payload: new Uint8Array() },
    { type: 1, conn, payload: new Uint8Array() },
  ]);
  room.phoneOpened(fakeSocket(), "2001:db8:1:ffff::/64");
  assert.equal(phone.sent.length, 0, "the next stranger can't take the phone's place");
  room.hostMessage(host, frame(2, conn, new Uint8Array([2])));
  assert.deepEqual(phone.sent.at(-1), new Uint8Array([2]));
});

test("strangers from many addresses can't keep the computer out of its own room", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const strangers = [];
  for (let subnet = 0; strangers.length < MAX_PENDING_HOSTS; subnet++)
    for (let i = 0; i < PENDING_PER_ADDRESS; i++) {
      const stranger = fakeSocket();
      strangers.push(stranger);
      room.hostOpened(stranger, `2001:db8:1:${subnet.toString(16)}::/64`);
    }
  const real = fakeSocket();
  room.hostOpened(real, "198.51.100.1");
  assertParked(strangers[0], 4503, "slow-down");
  room.hostOpened(fakeSocket(), "2001:db8:1:ffff::/64");
  room.hostMessage(real, proofFor(real, keys));
  assert.deepEqual(JSON.parse(real.sent.at(-1)), { t: "ready" });
});

test("a phone answered once every device place is taken is turned away, and those connected stay", () => {
  const room = createRoom({ id, nonce: randomNonce });
  const host = connectHost(room);
  const late = fakeSocket();
  const conn = room.phoneOpened(late, anotherAddress());
  const connected = Array.from({ length: MAX_PHONES }, () => answeredPhone(room, host));
  room.hostMessage(host, frame(2, conn, new Uint8Array([2])));
  assertParked(late, 4429, "too-many-phones");
  for (const phone of connected) assert.deepEqual(phone.sent.at(-1), new Uint8Array([2]));
});
