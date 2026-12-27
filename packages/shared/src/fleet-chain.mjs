import nacl from "tweetnacl";
import { b64url, fromB64url, helloName } from "./relay-crypto.mjs";

/**
 * A Fleet's signed member list. The directory stores and forwards it but can't write to it: every change is signed by a
 * member allowed to make it and names the change before it, so each device replays the list itself and refuses one that
 * was altered or reordered. A new device gets the newest change's hash (the head) from its invitation, and only believes a
 * list that passes through it.
 *
 * A record is `{ body, sig }`: `body` is the exact JSON text that was signed, so every language hashes the same bytes.
 */
export const FLEET_PROTOCOL = 2;
const MAX_MEMBERS = 64;
const KEY = /^[A-Za-z0-9_-]{43}$/;
const HOST_ID = /^[A-Za-z0-9_-]{22}$/;
const isKey = (value) => typeof value === "string" && KEY.test(value);
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const refuse = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
const bytesFor = (purpose, text) => encoder.encode(`milagre-fleet-${purpose}\n${text}`);
const digest = (purpose, text) => nacl.hash(bytesFor(purpose, text)).slice(0, 32);
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const unhex = (text) => Uint8Array.from(text.match(/../g), (pair) => parseInt(pair, 16));

/** The signing keys of a device, from the 64 hex digits it keeps to itself. */
const signerOf = (seed) => nacl.sign.keyPair.fromSeed(unhex(seed));
export const signKeyOf = (seed) => b64url(signerOf(seed).publicKey);

export function signRecord(purpose, value, seed) {
  const body = JSON.stringify(value);
  return { body, sig: b64url(nacl.sign.detached(bytesFor(purpose, body), signerOf(seed).secretKey)) };
}
function bodyOf(record) {
  if (typeof record?.body !== "string" || typeof record.sig !== "string") refuse("Invalid Fleet record.");
  const value = JSON.parse(record.body);
  return value && typeof value === "object" ? value : refuse("Invalid Fleet record.");
}
function assertSigned(purpose, record, key) {
  let valid = false;
  try {
    valid = Boolean(key) && nacl.sign.detached.verify(bytesFor(purpose, record.body), fromB64url(record.sig), fromB64url(key));
  } catch {
    valid = false;
  }
  if (!valid) refuse("A Fleet change is not signed by the member it names.");
}

export function canReach(member, computer) {
  return member.id !== computer.id && computer.kind === "computer" && (member.scope === "all" || member.scope.includes(computer.id));
}

export function fleetPermission(input, actor, members) {
  const scope = input.scope;
  if (!["full", "chats"].includes(input.access) || (actor.access === "chats" && input.access !== "chats"))
    throw new Error("Choose an access level you can grant.");
  if (scope === "all") {
    if (actor.scope !== "all") throw new Error("You can only grant access to your selected computers.");
  } else if (
    !Array.isArray(scope) ||
    scope.length > 64 ||
    scope.some((id) => !members.some((m) => m.kind === "computer" && m.id === id) || (actor.scope !== "all" && !actor.scope.includes(id)))
  ) {
    throw new Error("Choose computers within your access.");
  }
  const role = input.role ?? "member";
  if (!["admin", "approver", "member"].includes(role) || (role !== "member" && actor.role !== "admin"))
    throw new Error("Only an administrator can appoint approvers.");
  return { access: input.access, scope: scope === "all" ? scope : [...new Set(scope)], role };
}

/** Whether `target` is the administrator the Fleet can't do without. */
export const isLastAdmin = (members, target) => target.role === "admin" && !members.some((m) => m !== target && m.role === "admin");

export const withoutMember = (members, id) =>
  members.filter((m) => m.id !== id).map((m) => (Array.isArray(m.scope) ? { ...m, scope: m.scope.filter((other) => other !== id) } : m));

const isAddress = (host) => typeof host?.hostId === "string" && HOST_ID.test(host.hostId) && isKey(host.key);
function identityOf(input) {
  const name = helloName(input?.name);
  if (!name || !["phone", "computer"].includes(input.kind) || !isKey(input.id) || !isKey(input.key)) refuse("Invalid Fleet member.");
  if (input.sign != null && !isKey(input.sign)) refuse("Invalid Fleet member.");
  const host = input.kind === "computer" && isAddress(input.host) ? { hostId: input.host.hostId, key: input.host.key } : null;
  return { id: input.id, name, kind: input.kind, key: input.key, sign: input.sign ?? null, host };
}
const OWNER = { role: "admin", access: "full", scope: "all" };

function firstMembers(entry) {
  if (entry.v !== FLEET_PROTOCOL || entry.op !== "create" || !Array.isArray(entry.members) || !entry.members.length) refuse("Invalid Fleet record.");
  const members = entry.members.map((member) => ({ ...identityOf(member), role: member.role, access: member.access, scope: member.scope }));
  const repeats = (values) => new Set(values).size !== values.length;
  const signing = members.flatMap((m) => m.sign ?? []);
  if (members.length > MAX_MEMBERS || repeats(members.map((m) => m.id)) || repeats(members.map((m) => m.key)) || repeats(signing))
    refuse("Invalid Fleet member.");
  for (const member of members) Object.assign(member, fleetPermission(member, OWNER, members));
  if (members.some((m) => m.role !== "member" && !m.sign)) refuse("Invalid Fleet member.");
  if (members[0].id !== entry.by || members[0].role !== "admin") refuse("Invalid Fleet record.");
  return members;
}

function changedMembers(members, actor, entry) {
  if (entry.op === "leave") {
    if (members.length > 1 && isLastAdmin(members, actor)) refuse("Choose another administrator first.");
    return withoutMember(members, actor.id);
  }
  if (entry.op === "allow") {
    if (actor.role === "member") refuse("An authorized approver must do this.", 403);
    const added = { ...identityOf(entry.member), host: null };
    if (!added.sign) refuse("Invalid Fleet member.");
    if (members.length >= MAX_MEMBERS) refuse("This fleet is full.");
    if (members.some((m) => m.id === added.id || m.key === added.key || m.sign === added.sign)) refuse("This device already belongs to the fleet.", 409);
    return [...members, { ...added, ...fleetPermission(entry, actor, members) }];
  }
  if (actor.role !== "admin") refuse("An administrator must do this.", 403);
  const target = members.find((m) => m.id === entry.id) ?? refuse("Unknown member.", 404);
  if (entry.op === "sign-key") {
    if (target.sign || !isKey(entry.sign) || members.some((m) => m.sign === entry.sign)) refuse("This device already has a signing key.", 409);
    return members.map((m) => (m === target ? { ...m, sign: entry.sign } : m));
  }
  if (entry.op === "remove") {
    if (members.length > 1 && isLastAdmin(members, target)) refuse("Choose another administrator first.");
    return withoutMember(members, target.id);
  }
  if (entry.op !== "edit") refuse("Unknown Fleet action.");
  if (entry.role !== "admin" && isLastAdmin(members, target)) refuse("Choose another administrator first.");
  const permission = fleetPermission(entry, actor, members);
  if (permission.role !== "member" && !target.sign) refuse("Update Milagre on that device before making it an admin or approver.");
  return members.map((m) => (m === target ? { ...m, ...permission } : m));
}

/** The list after one more record, `{ root, head, count, members }`. Throws unless a member allowed to make the change signed it. */
export function extendChain(chain, record) {
  const entry = bodyOf(record);
  const head = b64url(digest("hash", record.body));
  if (!chain) {
    const members = firstMembers(entry);
    assertSigned("change", record, members[0].sign);
    return { root: head, head, count: 1, members };
  }
  if (entry.prev !== chain.head) refuse("Fleet changed. Review the current access and try again.", 409);
  const actor = chain.members.find((m) => m.id === entry.by) ?? refuse("Unknown member.", 403);
  assertSigned("change", record, actor.sign);
  return { root: chain.root, head, count: chain.count + 1, members: changedMembers(chain.members, actor, entry) };
}

export const firstRecord = (by, members, seed) => signRecord("change", { v: FLEET_PROTOCOL, op: "create", by, members }, seed);
export const changeRecord = (chain, by, change, seed) => signRecord("change", { ...change, prev: chain.head, by }, seed);

/** Where a computer is reached, signed by that computer. Only its id and key matter: the key authenticates every connection. */
export const routeRecord = (root, id, host, at, seed) => signRecord("route", { root, id, hostId: host.hostId, key: host.key, at }, seed);
export function openRoute(chain, record) {
  const route = bodyOf(record);
  const member = chain.members.find((m) => m.id === route.id);
  if (route.root !== chain.root || !isAddress(route) || !Number.isFinite(route.at)) refuse("Invalid Fleet record.");
  assertSigned("route", record, member?.sign);
  return { id: route.id, hostId: route.hostId, key: route.key, at: route.at };
}

/** Text only the holder of the other key can read, and which only the two of them could have written. */
export function sealFor(purpose, text, theirKey, secretKey, random) {
  const nonce = random(24);
  const sealed = nacl.box(bytesFor(purpose, text), nonce, fromB64url(theirKey), secretKey);
  const out = new Uint8Array(24 + sealed.length);
  out.set(nonce);
  out.set(sealed, 24);
  return b64url(out);
}
export function openFrom(purpose, sealed, theirKey, secretKey) {
  try {
    const bytes = fromB64url(sealed);
    const plain = nacl.box.open(bytes.slice(24), bytes.slice(0, 24), fromB64url(theirKey), secretKey);
    const text = plain ? decoder.decode(plain) : "";
    const prefix = `milagre-fleet-${purpose}\n`;
    return text.startsWith(prefix) ? text.slice(prefix.length) : null;
  } catch {
    return null;
  }
}

/** What an invitation's secret gives: the ticket the directory checks, and the key that vouches for the device, which it never sees. */
export const inviteTicket = (secret) => hex(digest("ticket", secret));
export const inviteKey = (secret) => hex(digest("vouch", secret));

function hmac(key, text) {
  const pad = (value) => {
    const block = new Uint8Array(128).fill(value);
    unhex(key).forEach((byte, index) => (block[index] ^= byte));
    return block;
  };
  const joined = (a, b) => {
    const out = new Uint8Array(a.length + b.length);
    out.set(a);
    out.set(b, a.length);
    return out;
  };
  return nacl.hash(joined(pad(0x5c), nacl.hash(joined(pad(0x36), text))));
}

/** A device's request to join, vouched for with the invitation's key, and the code both screens show. */
export function joinRequest(member, key) {
  const { id, name, kind, key: deviceKey, sign } = member;
  const body = JSON.stringify({ id, name, kind, key: deviceKey, sign });
  return { body, mac: b64url(hmac(key, bytesFor("join", body))) };
}
export function joinCode(request, key) {
  const bytes = hmac(key, bytesFor("code", request.body));
  return String(new DataView(bytes.buffer, bytes.byteOffset).getUint32(0) % 1000000).padStart(6, "0");
}
/** The member a request names, or null when the invitation's key doesn't vouch for it. */
export function openJoinRequest(request, key) {
  try {
    const expected = hmac(key, bytesFor("join", request.body));
    const given = fromB64url(request.mac);
    if (given.length !== expected.length || !nacl.verify(given, expected)) return null;
    const member = identityOf(JSON.parse(request.body));
    return member.sign ? member : null;
  } catch {
    return null;
  }
}
