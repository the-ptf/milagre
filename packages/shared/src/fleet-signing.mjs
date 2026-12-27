import {
  changeRecord,
  extendChain,
  firstRecord,
  inviteKey,
  inviteTicket,
  joinCode,
  openFrom,
  openJoinRequest,
  openRoute,
  routeRecord,
  sealFor,
  signKeyOf,
} from "./fleet-chain.mjs";

const UNSIGNED = "The Fleet directory sent a member list that your devices didn't sign. Nothing changed on this device.";
const manages = (member) => member.role !== "member";
const offerText = (fleet, id, sign) => JSON.stringify([fleet, id, sign]);

/** Adds the records this device hasn't seen. Without a list yet, it takes only one that passes through the change it knows of. */
function followRecords(state, { from, records }) {
  if (!Array.isArray(records) || from !== (state.chain?.count ?? 0)) throw new Error(UNSIGNED);
  let chain = state.chain;
  let known = Boolean(chain) || !state.head;
  for (const record of records) {
    chain = extendChain(chain, record);
    known ||= chain.head === state.head;
  }
  if (!chain || !known) throw new Error(UNSIGNED);
  return chain;
}

function followRoutes(chain, saved = {}, records = []) {
  const routes = Object.fromEntries(Object.entries(saved).filter(([id]) => chain.members.some((m) => m.id === id)));
  const checked = new Set(Object.values(routes).map((route) => route.body));
  for (const record of records) {
    if (checked.has(record?.body)) continue;
    try {
      const { id, ...route } = openRoute(chain, record);
      if (!routes[id] || route.at > routes[id].at) routes[id] = { ...route, body: record.body };
    } catch {
      /* a route its computer didn't sign is no route */
    }
  }
  return routes;
}

/** The inviter can answer a request, and so can every administrator when one of them sent the invitation. */
const answersFor = (chain, inviter) => chain.members.filter((m) => m.id === inviter.id || (inviter.role === "admin" && m.role === "admin"));

function openRequests({ chain, requests, secretKey, now }) {
  if (!Array.isArray(requests)) return [];
  return requests.flatMap(({ issuer, sealed, request, until }) => {
    const inviter = chain.members.find((m) => m.id === issuer);
    const text = inviter && openFrom("invite", sealed, inviter.key, secretKey);
    if (!text) return [];
    const [key, expires] = JSON.parse(text);
    const member = expires > now && openJoinRequest(request, key);
    return member ? [{ member: { ...member, host: null }, code: joinCode(request, key), until: Math.min(until, expires), mac: request.mac }] : [];
  });
}

/**
 * What a signed answer means to this device: only members on the signed list, each computer only at a host whose key is
 * signed, and only requests an invitation vouches for. When it was last seen and its addresses are the directory's word.
 */
export function readSigned({ state, answer, me, secretKey, now }) {
  if (!answer.chain) throw new Error(UNSIGNED);
  const chain = followRecords(state, answer.chain);
  const routes = followRoutes(chain, state.routes, answer.chain.routes);
  const said = new Map((Array.isArray(answer.members) ? answer.members : []).map((m) => [m.id, m]));
  const members = chain.members.map((member) => {
    const { host, lastSeen } = said.get(member.id) ?? {};
    const signed = routes[member.id] ?? member.host;
    const reached = signed && host?.hostId === signed.hostId && host.key === signed.key ? host : null;
    return { ...member, host: reached, ...(Number.isFinite(lastSeen) ? { lastSeen } : {}) };
  });
  const snapshot = {
    me,
    revision: chain.count,
    members,
    requests: openRequests({ chain, requests: answer.requests, secretKey, now }),
    signed: true,
    unsigned: [],
  };
  return { chain, routes, head: chain.head, snapshot };
}

/** The signing key a member offers, when it proves it holds the member's device key. */
function offeredKey(fleet, member, offer, secretKey) {
  const known = offer?.proof && openFrom("sign-key", offer.proof, member.key, secretKey);
  return known === offerText(fleet, member.id, offer?.sign) ? offer.sign : null;
}

/** An unsigned list as before, with the managers this administrator still waits for before the list can be signed. */
export function readUnsigned({ state, answer, me, secretKey }) {
  const { signers, protocol, ...snapshot } = answer;
  const mine = snapshot.members?.find((m) => m.id === me);
  const waiting =
    protocol && mine?.role === "admin"
      ? snapshot.members.filter((m) => m.id !== me && manages(m) && !offeredKey(state.fleet, m, signers?.[m.id], secretKey)).map((m) => m.name)
      : [];
  return { ...snapshot, signed: false, unsigned: waiting };
}

/** What this device can do now to get the list signed, or a signing key onto it; null when there is nothing to do. */
export function upkeep({ state, answer, me, secretKey, random }) {
  if (!answer.protocol || !state.snapshot?.members) return null;
  const { members } = state.snapshot;
  const mine = members.find((m) => m.id === me);
  if (!mine) return null;
  const sign = signKeyOf(state.signer);
  const offers = answer.signers ?? {};
  const admins = members.filter((m) => m.role === "admin" && m.id !== me);
  const offered = offers[me];
  if (!(state.chain && mine.sign) && admins.some((m) => offered?.sign !== sign || !offered.for?.includes(m.id))) {
    const proofs = Object.fromEntries(admins.map((m) => [m.id, sealFor("sign-key", offerText(state.fleet, me, sign), m.key, secretKey, random)]));
    return { op: "sign-key", sign, proofs };
  }
  if (mine.role !== "admin") return null;
  if (state.chain) {
    if (mine.sign !== sign) return null;
    for (const member of members) {
      const key = member.sign ? null : offeredKey(state.fleet, member, offers[member.id], secretKey);
      if (key && !members.some((m) => m.sign === key))
        return { op: "change", record: changeRecord(state.chain, me, { op: "sign-key", id: member.id, sign: key }, state.signer) };
    }
    return null;
  }
  if (state.snapshot.unsigned.length) return null;
  const others = members.filter((m) => m !== mine);
  const listed = (m, key) => ({
    id: m.id,
    name: m.name,
    kind: m.kind,
    key: m.key,
    sign: key,
    host: m.host ? { hostId: m.host.hostId, key: m.host.key } : null,
    role: m.role,
    access: m.access,
    scope: m.scope,
  });
  const taken = new Set([sign]);
  const keyOf = (member) => {
    const key = offeredKey(state.fleet, member, offers[member.id], secretKey);
    if (!key || taken.has(key)) return null;
    taken.add(key);
    return key;
  };
  const list = [listed(mine, sign), ...others.map((m) => listed(m, keyOf(m)))];
  return { op: "protect", record: firstRecord(me, list, state.signer), revision: state.snapshot.revision };
}

const fail = (message, status) => {
  throw Object.assign(new Error(message), { status });
};

function askedBy(snapshot, { id, code }) {
  const asked = snapshot?.requests?.find((r) => r.member.id === id);
  return asked?.code === code ? asked : fail("The request has changed or expired.", 409);
}
/** A refusal names the very request it answers, so it can't take away a newer one from the same device. */
export const signedDenial = ({ state, command }) => ({ op: "deny", id: command.id, mac: askedBy(state.snapshot, command).mac });

/** A change to a signed list, signed by this device and checked here first, as the command the directory takes. */
export function signedChange({ state, command, me }) {
  const { chain, snapshot, signer } = state;
  if (chain.members.find((m) => m.id === me)?.sign !== signKeyOf(signer))
    fail("This device can't sign Fleet changes yet. Ask an admin to do this, or try again in a minute.", 409);
  if (command.revision !== undefined && command.revision !== chain.count) fail("Fleet changed. Review the current access and try again.", 409);
  const { op, id, access, scope, role = "member" } = command;
  let change = { op };
  let mac;
  if (op === "remove") change = { op, id };
  if (op === "edit") change = { op, id, access, scope, role };
  if (op === "allow") {
    const asked = askedBy(snapshot, command);
    const { name, kind, key, sign } = asked.member;
    mac = asked.mac;
    change = { op, member: { id, name, kind, key, sign }, access, scope, role };
  }
  const record = changeRecord(chain, me, change, signer);
  extendChain(chain, record);
  return { op: "change", record, ...(mac ? { mac } : {}) };
}

/**
 * An invitation to a signed Fleet: its key goes sealed to those who may answer the request, and never to the directory in
 * the clear. Whoever holds the key can make up a request with a matching code, so an approver never gets an administrator's.
 */
export function signedInvite({ chain, me, secret, expires, secretKey, random }) {
  const inviter = chain.members.find((m) => m.id === me);
  if (!inviter || !manages(inviter)) fail("An authorized approver must do this.", 403);
  const text = JSON.stringify([inviteKey(secret), expires]);
  const keys = Object.fromEntries(answersFor(chain, inviter).map((m) => [m.id, sealFor("invite", text, m.key, secretKey, random)]));
  return { op: "invite", invite: inviteTicket(secret), keys };
}

export function signedHost({ state, host, me, now }) {
  const mine = state.chain.members.find((m) => m.id === me);
  if (!host || !mine?.sign) return { op: "host", host };
  const at = Math.max(now, (state.routes?.[me]?.at ?? 0) + 1);
  return { op: "host", host, route: routeRecord(state.chain.root, me, host, at, state.signer) };
}
