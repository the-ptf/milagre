import { FLEET_INVITE_MS, fleetId, fleetCode, fleetMember, fleetPermission } from "@milagre/shared/fleet";
import { FLEET_PROTOCOL } from "@milagre/shared/fleet-chain";
import { createSignedFleet, offerKey, offersFor, protectFleet, signedCommand } from "./fleet-signed.mjs";

const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
const admin = (member) => {
  if (member.role !== "admin") fail("An administrator must do this.", 403);
};
const approver = (member) => {
  if (member.role === "member") fail("An authorized approver must do this.", 403);
};
const refuseTakenHost = (members, member) => {
  const hostId = member.host?.hostId;
  if (hostId && members.some((m) => m.id !== member.id && m.host?.hostId === hostId)) fail("Computer already shares in this fleet.", 409);
};

function joinFleet({ op, pending, actor, state, command, allowLocalRelay }) {
  if (op === "read" && pending)
    return {
      state,
      result: { pending: true, code: pending.code, until: pending.until },
    };
  if (op !== "join") fail("This device has no Fleet access.", 403);
  const invitation = state.invites.find((i) => i.hash === fleetId(command.invite));
  if (!invitation || (invitation.member && invitation.member.id !== actor) || (pending && pending !== invitation)) fail("Invitation unavailable.", 403);
  const member = fleetMember(command.member, actor, { allowLocalRelay });
  const others = [...state.members, ...state.invites.flatMap((i) => (i.member && i.member.id !== actor ? [i.member] : []))];
  if (others.some((m) => m.key === member.key)) fail("This device already belongs to the fleet.", 409);
  refuseTakenHost(others, member);
  if (invitation.member && JSON.stringify(invitation.member) !== JSON.stringify(member)) fail("Request identity changed. Use a new invitation.", 409);
  invitation.member = member;
  invitation.code = fleetCode(invitation.hash, actor);
  return {
    state,
    result: { pending: true, code: invitation.code, until: invitation.until },
  };
}

function updateMember(state, me, actor, op, command) {
  const target = state.members.find((m) => m.id === (op === "leave" ? actor : command.id));
  if (op !== "leave") admin(me);
  if (!target) fail("Unknown member.", 404);
  if (
    target.role === "admin" &&
    (state.members.length > 1 || op === "edit") &&
    !state.members.some((m) => m !== target && m.role === "admin") &&
    (op !== "edit" || command.role !== "admin")
  )
    fail("Choose another administrator first.");
  if (op === "edit") Object.assign(target, fleetPermission(command, me, state.members));
  else {
    state.members = state.members.filter((m) => m !== target);
    for (const m of state.members) if (Array.isArray(m.scope)) m.scope = m.scope.filter((id) => id !== target.id);
  }
  state.invites = state.invites.filter((i) => i.issuer !== target.id);
}

export function fleetCommand({ fleet, actor, command, state, now, allowLocalRelay = false }) {
  if (!command || typeof command !== "object") fail("Invalid Fleet request.");
  const op = command.op;
  if (state?.signed) return signedCommand({ actor, command, state, now, allowLocalRelay });
  if (!state) {
    if (op !== "create" || actor !== fleet) fail("Unknown fleet.", 404);
    if (command.record) return createSignedFleet({ actor, command, now, allowLocalRelay });
    const owner = fleetMember(command.member, actor, { allowLocalRelay });
    state = {
      revision: 1,
      members: [{ ...owner, role: "admin", access: "full", scope: "all" }],
      invites: [],
    };
  }
  state.invites = state.invites.filter((i) => i.until > now);
  const me = state.members.find((m) => m.id === actor);
  const pending = state.invites.find((i) => i.member?.id === actor);
  const snapshot = () => ({
    revision: state.revision,
    me: actor,
    members: state.members,
    requests: me?.role === "member" ? [] : state.invites.filter((i) => i.member).map((i) => ({ member: i.member, code: i.code, until: i.until })),
    protocol: FLEET_PROTOCOL,
    signers: offersFor(state.signers, actor),
  });
  if (!me) return joinFleet({ op, pending, actor, state, command, allowLocalRelay });
  const heartbeat = !me.lastSeen || now - me.lastSeen >= 30000;
  if (heartbeat) me.lastSeen = now;
  if (op === "sign-key") {
    state = offerKey(state, state.members, actor, command);
    return { state, result: snapshot() };
  }
  if (op === "protect") return protectFleet({ actor, command, state, now });
  if (op === "create" || op === "read" || op === "join") return { state, result: snapshot(), heartbeat };
  if (command.revision !== undefined && command.revision !== state.revision) fail("Fleet changed. Review the current access and try again.", 409);
  if (op === "invite") {
    approver(me);
    const hash = fleetId(command.invite);
    if (!state.invites.some((i) => i.hash === hash)) {
      if (state.invites.length >= 16) fail("Too many invitations.", 409);
      state.invites.push({ hash, issuer: actor, until: now + FLEET_INVITE_MS });
    }
  } else if (op === "allow" || op === "deny") {
    approver(me);
    const invitation = state.invites.find((i) => i.member?.id === command.id);
    if (!invitation || invitation.code !== command.code) fail("The request has changed or expired.", 409);
    if (op === "allow") {
      if (state.members.length >= 64) fail("This fleet is full.");
      refuseTakenHost(state.members, invitation.member);
      state.members.push({
        ...invitation.member,
        ...fleetPermission(command, me, state.members),
      });
    }
    state.invites = state.invites.filter((i) => i !== invitation);
  } else if (op === "remove" || op === "leave" || op === "edit") {
    updateMember(state, me, actor, op, command);
  } else if (op === "host") {
    if (me.kind !== "computer") fail("Only a computer can share Projects.", 403);
    const host = fleetMember({ ...me, host: command.host }, actor, {
      allowLocalRelay,
    }).host;
    refuseTakenHost(state.members, { id: me.id, host });
    me.host = host;
  } else fail("Unknown Fleet action.");
  state.revision++;
  return { state, result: snapshot() };
}
