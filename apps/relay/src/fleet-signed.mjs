import { FLEET_INVITE_MS, fleetId, fleetMember } from "@milagre/shared/fleet";
import { extendChain, FLEET_PROTOCOL, openRoute } from "@milagre/shared/fleet-chain";

/**
 * A Fleet whose members sign its list (packages/shared/src/fleet-chain.mjs). The directory keeps the records, checks each
 * one as every device will, and hands them on. It decides nothing: a device believes only what it can check itself.
 */
const MAX_HISTORY = 700_000;
const MAX_LIST = 200 * 1024;
const MAX_CHANGE = 4096;
const MAX_SEALED = 512;
const MAX_REQUEST = 1024;
const KEY = /^[A-Za-z0-9_-]{43}$/;
const SEEN_MS = 30_000;

const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
const OUTDATED = "Update Milagre on this device to change this Fleet.";
const isSealed = (value) => typeof value === "string" && value.length <= MAX_SEALED;
const sealedBy = (value, allowed) =>
  Object.fromEntries(Object.entries(value && typeof value === "object" ? value : {}).filter(([id, sealed]) => allowed(id) && isSealed(sealed)));

function recordOf(value, max = MAX_CHANGE) {
  if (typeof value?.body !== "string" || typeof value.sig !== "string" || value.body.length + value.sig.length > max) fail("Invalid Fleet record.");
  return { body: value.body, sig: value.sig };
}

/** The signing key a member offers and, for each administrator, the proof that it holds the member's device key. */
export function offerKey(state, members, actor, { sign, proofs }) {
  if (typeof sign !== "string" || !KEY.test(sign)) fail("Invalid Fleet request.");
  const isAdmin = (id) => members.some((m) => m.id === id && m.role === "admin");
  return { ...state, signers: { ...state.signers, [actor]: { sign, proofs: sealedBy(proofs, isAdmin) } } };
}
export function offersFor(signers = {}, actor) {
  return Object.fromEntries(
    Object.entries(signers).flatMap(([id, { sign, proofs }]) => {
      if (id === actor) return [[id, { sign, for: Object.keys(proofs) }]];
      return proofs[actor] ? [[id, { sign, proof: proofs[actor] }]] : [];
    }),
  );
}

function answer(state, actor, command) {
  const { chain, records, routes } = state.signed;
  const result = {
    protocol: FLEET_PROTOCOL,
    revision: chain.count,
    me: actor,
    members: chain.members.map(({ id, name, kind, key, role, access, scope }) => ({
      id,
      name,
      kind,
      key,
      role,
      access,
      scope,
      host: state.hosts[id] ?? null,
      lastSeen: state.seen[id],
    })),
    requests: [],
  };
  if (!Number.isInteger(command.have) || command.have < 0) return result;
  const from = Math.min(command.have, records.length);
  const manages = chain.members.some((m) => m.id === actor && m.role !== "member");
  const waiting = manages ? state.invites.filter((i) => i.request) : [];
  return {
    ...result,
    requests: waiting.map(({ issuer, keys, request, until }) => ({ issuer, sealed: keys[actor], request, until })),
    signers: offersFor(state.signers, actor),
    chain: { from, records: records.slice(from), routes: Object.values(routes) },
  };
}

function started(actor, record, now, rest = {}) {
  const chain = extendChain(null, record);
  if (chain.members[0].id !== actor) fail("Invalid Fleet record.");
  return { signed: { chain, records: [record], routes: {} }, hosts: {}, seen: { [actor]: now }, invites: [], signers: {}, ...rest };
}
export function createSignedFleet({ actor, command, now, allowLocalRelay }) {
  const { host } = fleetMember(command.member, actor, { allowLocalRelay });
  const state = started(actor, recordOf(command.record, MAX_LIST), now, { hosts: { [actor]: host } });
  if (state.signed.chain.members.length !== 1) fail("Invalid Fleet record.");
  return { state, result: answer(state, actor, command) };
}

/** A key on the list needs no offer. */
const offersWithoutKey = (signers = {}, members) => Object.fromEntries(Object.entries(signers).filter(([id]) => members.some((m) => m.id === id && !m.sign)));

/** An administrator signs the list the Fleet has now, once, after its open invitations are answered or run out. From then on only signed changes count. */
export function protectFleet({ actor, command, state, now }) {
  if (state.members.find((m) => m.id === actor)?.role !== "admin") fail("An administrator must do this.", 403);
  if (command.revision !== state.revision) fail("Fleet changed. Review the current access and try again.", 409);
  if (state.invites.length) fail("Fleet has an open invitation. It is signed once that ends.", 409);
  const next = started(actor, recordOf(command.record, MAX_LIST), now, {
    hosts: Object.fromEntries(state.members.filter((m) => m.host).map((m) => [m.id, m.host])),
    seen: Object.fromEntries(state.members.filter((m) => m.lastSeen).map((m) => [m.id, m.lastSeen])),
  });
  const { members } = next.signed.chain;
  next.signers = offersWithoutKey(state.signers, members);
  if (members.length !== state.members.length || state.members.some((m) => !members.some((n) => n.id === m.id && n.key === m.key && n.role === m.role)))
    fail("Fleet changed. Review the current access and try again.", 409);
  return { state: next, result: answer(next, actor, command) };
}

function join({ actor, command, state }) {
  const pending = state.invites.find((i) => i.member === actor);
  if (command.op === "read" && pending) return { state, result: { pending: true, until: pending.until } };
  if (command.op !== "join") fail("This device has no Fleet access.", 403);
  const { body, mac } = command.request ?? fail("Update Milagre on this device to join this Fleet.");
  if (typeof body !== "string" || typeof mac !== "string" || body.length > MAX_REQUEST || mac.length > 128) fail("Invalid Fleet request.");
  const invitation = state.invites.find((i) => i.hash === fleetId(command.invite));
  if (!invitation || (invitation.member && invitation.member !== actor) || (pending && pending !== invitation)) fail("Invitation unavailable.", 403);
  if (JSON.parse(body)?.id !== actor) fail("Invalid Fleet request.");
  if (invitation.request && invitation.request.body !== body) fail("Request identity changed. Use a new invitation.", 409);
  Object.assign(invitation, { member: actor, request: { body, mac } });
  return { state, result: { pending: true, until: invitation.until } };
}

function setHost({ actor, command, state, allowLocalRelay }) {
  const { chain, routes } = state.signed;
  const me = chain.members.find((m) => m.id === actor);
  if (me.kind !== "computer") fail("Only a computer can share Projects.", 403);
  const { host } = fleetMember({ ...me, host: command.host }, actor, { allowLocalRelay });
  if (host && Object.entries(state.hosts).some(([id, other]) => id !== actor && other?.hostId === host.hostId))
    fail("Computer already shares in this fleet.", 409);
  if (host && me.sign) {
    const record = recordOf(command.route ?? fail(OUTDATED, 409));
    const route = openRoute(chain, record);
    if (route.id !== actor || route.hostId !== host.hostId || route.key !== host.key) fail("Invalid Fleet record.");
    routes[actor] = record;
  }
  state.hosts[actor] = host;
}

const liveRequest = (state, id, mac) =>
  state.invites.find((i) => i.member === id && i.request?.mac === mac && typeof mac === "string") ?? fail("The request has changed or expired.", 409);

function change({ actor, command, state }) {
  const { signed } = state;
  const record = recordOf(command.record);
  const { by, op, member } = JSON.parse(record.body) ?? {};
  if (by !== actor) fail("Invalid Fleet record.");
  if (op === "allow") liveRequest(state, member?.id, command.mac);
  const history = signed.records.reduce((size, r) => size + r.body.length + r.sig.length, record.body.length);
  if (history > MAX_HISTORY && op !== "remove" && op !== "leave") fail("This fleet has changed too many times. Start a new one.");
  signed.chain = extendChain(signed.chain, record);
  signed.records.push(record);
  const listed = (id) => signed.chain.members.some((m) => m.id === id);
  const manages = (id) => signed.chain.members.some((m) => m.id === id && m.role !== "member");
  state.signers = offersWithoutKey(state.signers, signed.chain.members);
  for (const kept of [state.hosts, state.seen, signed.routes]) for (const id of Object.keys(kept)) if (!listed(id)) delete kept[id];
  state.invites = state.invites.filter((i) => manages(i.issuer) && !listed(i.member));
}

export function signedCommand({ actor, command, state, now, allowLocalRelay }) {
  const { op } = command;
  state.invites = state.invites.filter((i) => i.until > now);
  const me = state.signed.chain.members.find((m) => m.id === actor);
  if (!me) return join({ actor, command, state });
  const heartbeat = !state.seen[actor] || now - state.seen[actor] >= SEEN_MS;
  if (heartbeat) state.seen[actor] = now;
  const done = (next = state) => ({ state: next, result: answer(next, actor, command), heartbeat });
  if (op === "create" || op === "read" || op === "join") return done();
  if (op === "sign-key") return done(me.sign ? state : offerKey(state, state.signed.chain.members, actor, command));
  if (op === "host") setHost({ actor, command, state, allowLocalRelay });
  else if (op === "change") change({ actor, command, state });
  else if (op === "invite" || op === "deny") {
    if (me.role === "member") fail("An authorized approver must do this.", 403);
    if (op === "deny") {
      const denied = liveRequest(state, command.id, command.mac);
      state.invites = state.invites.filter((i) => i !== denied);
    } else {
      if (!command.keys) fail(OUTDATED, 409);
      const hash = fleetId(command.invite);
      if (state.invites.length >= 16) fail("Too many invitations.", 409);
      const keys = sealedBy(command.keys, (id) => state.signed.chain.members.some((m) => m.id === id));
      if (!state.invites.some((i) => i.hash === hash)) state.invites.push({ hash, issuer: actor, until: now + FLEET_INVITE_MS, keys });
    }
  } else fail(OUTDATED, 409);
  return done();
}
