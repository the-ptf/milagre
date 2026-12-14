export const FLEET_SETTING_DESCRIPTION = "Pair this device once to reach computers in your Fleet. Turning this off pauses Fleet connections on this device.";
import nacl from "tweetnacl";
import { b64url, helloName } from "./relay-crypto.mjs";
import { validRelay } from "./pairing-link.mjs";

export const FLEET_LEASE_MS = 24 * 60 * 60 * 1000;
export const FLEET_INVITE_MS = 10 * 60 * 1000;
export { FLEET_CHANNEL_TOKEN } from "./relay-crypto.mjs";
export const FLEET_ORIGIN = "https://relay.milagre.cloud";
const keyPattern = /^[a-zA-Z0-9_-]{43}$/;
const secretPattern = /^[a-f0-9]{64}$/;
export const fleetSecret = (random) => Array.from(random(32), (n) => n.toString(16).padStart(2, "0")).join("");
export function fleetId(secret) {
  if (!secretPattern.test(secret)) throw new Error("Invalid Fleet credential.");
  return b64url(nacl.hash(new TextEncoder().encode(secret)).slice(0, 32));
}
export function fleetCode(invite, member) {
  const bytes = nacl.hash(new TextEncoder().encode(JSON.stringify([invite, member])));
  return String(new DataView(bytes.buffer, bytes.byteOffset).getUint32(0) % 1000000).padStart(6, "0");
}
export function parseFleetInvite(link) {
  const match = /^milagre:\/\/fleet\?id=([a-zA-Z0-9_-]{43})&invite=([a-f0-9]{64})$/.exec(link.trim());
  if (!match) throw new Error("Paste a Fleet invitation from Milagre.");
  return { fleet: match[1], invite: match[2] };
}
export function canReach(member, computer) {
  return member.id !== computer.id && computer.kind === "computer" && (member.scope === "all" || member.scope.includes(computer.id));
}
export function fleetMember(input, id, options = {}) {
  const name = helloName(input?.name);
  if (!name || !["phone", "computer"].includes(input?.kind) || !keyPattern.test(input.key)) throw new Error("Invalid Fleet member.");
  const host = input.kind === "computer" && input.host ? validRelay(input.host, options) : null;
  return { id, name, kind: input.kind, key: input.key, host };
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
  return {
    access: input.access,
    scope: scope === "all" ? scope : [...new Set(scope)],
    role,
  };
}
export async function fleetRequest(fleet, secret, command, origin = FLEET_ORIGIN) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(origin + "/v1/fleet/" + fleet, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + secret,
      },
      body: JSON.stringify(command),
      redirect: "error",
      signal: controller.signal,
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(body?.error || "The Fleet directory is unavailable."), { status: response.status });
    if (!body || typeof body !== "object") throw new Error("The Fleet directory sent an incomplete reply.");
    return body;
  } finally {
    clearTimeout(timer);
  }
}

export function localFleetRequest(origin) {
  if (!origin) return fleetRequest;
  if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin)) throw new Error("Use a loopback Fleet directory for local development.");
  return (id, secret, command) => fleetRequest(id, secret, command, origin);
}

export function createFleetClient({ read, write, discard, identity, random, request = fleetRequest, now = Date.now, changed = () => {}, shared = () => [] }) {
  let state;
  let queue = Promise.resolve();
  let pendingRead = null;
  let confirmed = false;
  async function save(next) {
    try {
      await write(next);
    } catch (error) {
      state = { ...(state ?? next), checked: 0, snapshot: null };
      changed();
      throw error;
    }
    state = next;
    changed();
  }
  const empty = () => ({ excluded: [], migrated: [], checked: 0 });
  async function run(command) {
    if (!state) {
      const saved = { ...(await read()) };
      delete saved.projects;
      state = { ...empty(), ...saved };
      changed();
    }
    const op = command.op;
    if (op === "local") return view();
    if (op === "forget") {
      await save({ ...empty(), migrated: state.migrated });
      return view();
    }
    if (op === "exclude" || op === "migrate") {
      if (!state.snapshot?.members) throw new Error("Join a fleet first.");
      if (op === "exclude") await save({ ...state, excluded: [...new Set(command.excluded)] });
      else
        await save({
          ...state,
          migrated: [...new Set([...state.migrated, ...(command.keys ?? [command.key])])],
        });
      return view();
    }
    let outgoing = command;
    let link;
    if (op === "create" || op === "join") {
      const invite = op === "join" ? parseFleetInvite(command.link) : null;
      if (state.secret && (state.fleet !== (invite?.fleet ?? fleetId(state.secret)) || state.snapshot?.members))
        throw new Error("Leave your current fleet first.");
      const member = await identity();
      const secret = state.secret ?? fleetSecret(random);
      await save({ ...state, fleet: invite?.fleet ?? fleetId(secret), secret });
      outgoing = { op, member, invite: invite?.invite };
    } else if (!state.secret) return view();
    if (op === "invite") {
      const invite = fleetSecret(random);
      outgoing = { op, invite };
      link = "milagre://fleet?id=" + state.fleet + "&invite=" + invite;
    }
    const started = now();
    let snapshot;
    try {
      snapshot = await request(state.fleet, state.secret, outgoing);
      confirmed = true;
    } catch (error) {
      if (op === "read" && error.status !== 403 && !confirmed) {
        confirmed = true;
        changed();
      }
      if (error.status === 403 && op === "read") {
        state = { ...state, checked: 0, snapshot: null };
        changed();
        try {
          await write(state);
        } catch (failure) {
          if (!discard) throw failure;
          await discard();
        }
      }
      throw error;
    }
    if (op === "leave") await save({ ...empty(), migrated: state.migrated });
    else await save({ ...state, snapshot, checked: started });
    return {
      ...view(),
      ...(link ? { link, until: started + FLEET_INVITE_MS } : {}),
    };
  }
  function view() {
    return {
      fleet: state?.fleet ?? null,
      snapshot: state?.snapshot ?? null,
      checked: state?.checked ?? 0,
      excluded: state?.excluded ?? [],
      migrated: state?.migrated ?? [],
    };
  }
  function access(key, kind) {
    if (!confirmed || !state?.snapshot?.members || now() < state.checked || now() - state.checked >= FLEET_LEASE_MS) return null;
    const me = state.snapshot.members.find((m) => m.id === state.snapshot.me);
    const member = state.snapshot.members.find((m) => m.key === key && m.kind === kind);
    return me?.host && member && canReach(member, me)
      ? {
          access: member.access,
          projects: shared(),
          expires: state.checked + FLEET_LEASE_MS,
        }
      : null;
  }
  return {
    view,
    access,
    command(command) {
      if (command.op === "local" && state) return Promise.resolve(view());
      if (command.op === "read" && pendingRead) return pendingRead;
      if (command.op !== "read") pendingRead = null;
      const next = queue.then(() => run(command));
      queue = next.catch(() => {});
      if (command.op === "read") {
        pendingRead = next;
        const clear = () => {
          if (pendingRead === next) pendingRead = null;
        };
        next.then(clear, clear);
      }
      return next;
    },
  };
}

export function fleetDestinations(state, now = Date.now()) {
  const snapshot = state?.snapshot;
  if (!snapshot?.members || now < state.checked || now - state.checked >= FLEET_LEASE_MS) return [];
  const me = snapshot.members.find((m) => m.id === snapshot.me);
  return me ? snapshot.members.filter((m) => m.host && canReach(me, m)) : [];
}
