export const FLEET_SETTING_DESCRIPTION = "Pair this device once to reach computers in your Fleet. Turning this off pauses Fleet connections on this device.";
import nacl from "tweetnacl";
import { b64url, helloName } from "./relay-crypto.mjs";
import { validRelay } from "./pairing-link.mjs";
import { canReach, extendChain, firstRecord, inviteKey, inviteTicket, joinCode, joinRequest, signKeyOf } from "./fleet-chain.mjs";
import { readSigned, readUnsigned, signedChange, signedDenial, signedHost, signedInvite, upkeep } from "./fleet-signing.mjs";

export { canReach, fleetPermission } from "./fleet-chain.mjs";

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
/** `head` names the newest change to a signed member list, so the directory can't hand the new device another one. Unsigned Fleets have none. */
export function parseFleetInvite(link) {
  const match = /^milagre:\/\/fleet\?id=([a-zA-Z0-9_-]{43})&invite=([a-f0-9]{64})(?:&head=([a-zA-Z0-9_-]{43}))?$/.exec(link.trim());
  if (!match) throw new Error("Paste a Fleet invitation from Milagre.");
  return { fleet: match[1], invite: match[2], ...(match[3] ? { head: match[3] } : {}) };
}
export const fleetInviteLink = ({ fleet, invite, head }) => `milagre://fleet?id=${fleet}&invite=${invite}${head ? `&head=${head}` : ""}`;
export function fleetMember(input, id, options = {}) {
  const name = helloName(input?.name);
  if (!name || !["phone", "computer"].includes(input?.kind) || !keyPattern.test(input.key)) throw new Error("Invalid Fleet member.");
  const host = input.kind === "computer" && input.host ? validRelay(input.host, options) : null;
  return { id, name, kind: input.kind, key: input.key, host };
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

const CHANGES = new Set(["allow", "edit", "remove", "leave"]);
/** What another try can fix once this device has read what changed. */
const AFTER_READING = new Set([...CHANGES, "invite", "host"]);
const NO_LIST = { chain: null, routes: {}, head: null, joinCode: null };

/** A Fleet command as the directory takes it, and what to save before sending it. */
async function prepare({ state, command, identity, secretKey, random, now }) {
  const { op } = command;
  if (op === "create" || op === "join") {
    const invite = op === "join" ? parseFleetInvite(command.link) : null;
    if (state.secret && (state.fleet !== (invite?.fleet ?? fleetId(state.secret)) || state.snapshot?.members))
      throw new Error("Leave your current fleet first.");
    const member = await identity();
    const secret = (invite && state.secret) || fleetSecret(random);
    const signer = (invite && state.signer) || fleetSecret(random);
    const listed = { id: fleetId(secret), ...member, sign: signKeyOf(signer) };
    const saved = { ...state, ...NO_LIST, secret, signer, fleet: invite?.fleet ?? listed.id };
    if (!invite) {
      const host = member.host && { hostId: member.host.hostId, key: member.host.key };
      const record = firstRecord(listed.id, [{ ...listed, host, role: "admin", access: "full", scope: "all" }], signer);
      return { save: { ...saved, head: extendChain(null, record).head }, outgoing: { op, member, record } };
    }
    if (!invite.head) return { save: saved, outgoing: { op, member, invite: invite.invite } };
    const key = inviteKey(invite.invite);
    const request = joinRequest(listed, key);
    return { save: { ...saved, head: invite.head, joinCode: joinCode(request, key) }, outgoing: { op, invite: inviteTicket(invite.invite), request } };
  }
  const me = fleetId(state.secret);
  if (op === "invite") {
    const invite = fleetSecret(random);
    const link = fleetInviteLink({ fleet: state.fleet, invite, head: state.chain?.head });
    return {
      link,
      outgoing: state.chain ? signedInvite({ chain: state.chain, me, secret: invite, expires: now + FLEET_INVITE_MS, secretKey, random }) : { op, invite },
    };
  }
  if (!state.chain) return { outgoing: command };
  if (CHANGES.has(op)) return { outgoing: signedChange({ state, command, me }) };
  if (op === "deny") return { outgoing: signedDenial({ state, command }) };
  return { outgoing: op === "host" ? signedHost({ state, host: command.host, me, now }) : command };
}

/** The state after an answer. Its errors carry no status: one the directory made up must not read as "removed". */
function settle({ state, answer, secretKey, checked }) {
  if (answer.pending) return { ...state, checked, snapshot: { pending: true, code: state.joinCode ?? answer.code, until: answer.until } };
  const me = fleetId(state.secret);
  if (!state.head && !answer.chain) return { ...state, checked, snapshot: readUnsigned({ state, answer, me, secretKey }) };
  try {
    return { ...state, checked, joinCode: null, ...readSigned({ state, answer, me, secretKey, now: checked }) };
  } catch (error) {
    throw new Error(error.message, { cause: error });
  }
}

/** `keys` gives this device's own key pair, whose public half `identity` names as `key`. */
export function createFleetClient({
  read,
  write,
  discard,
  identity,
  keys,
  random,
  request = fleetRequest,
  now = Date.now,
  changed = () => {},
  shared = () => [],
}) {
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
  const send = (outgoing) => request(state.fleet, state.secret, { ...outgoing, have: state.chain?.count ?? 0 });

  async function keepUp(answer, secretKey) {
    for (let step = 0; step < 4; step++) {
      const outgoing = upkeep({ state, answer, me: fleetId(state.secret), secretKey, random });
      if (!outgoing) return;
      const checked = now();
      answer = await send(outgoing);
      await save(settle({ state, answer, secretKey, checked }));
    }
  }

  async function readAgain(secretKey) {
    const checked = now();
    await save(settle({ state, answer: await send({ op: "read" }), secretKey, checked }));
  }

  async function ask(command, secretKey, retry = true) {
    if (state.head && !state.chain && AFTER_READING.has(command.op)) await readAgain(secretKey);
    const { save: saved, outgoing, link } = await prepare({ state, command, identity, secretKey, random, now: now() });
    const before = state;
    if (saved) await save(saved);
    const started = now();
    try {
      const answer = await send(outgoing);
      const next = command.op === "leave" ? { ...empty(), migrated: state.migrated } : settle({ state, answer, secretKey, checked: started });
      confirmed = true;
      return { next, answer, link, started };
    } catch (error) {
      if (command.op === "join" && error.status && before.joinCode) await save(before);
      if (!retry || error.status !== 409 || !AFTER_READING.has(command.op)) throw error;
      await readAgain(secretKey);
      if (!state.chain) throw error;
    }
    return ask(command, secretKey, false);
  }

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
    if (op !== "create" && op !== "join") {
      if (!state.secret) return view();
      state = { ...state, signer: state.signer ?? fleetSecret(random) };
    }
    const { secretKey } = await keys();
    let asked;
    try {
      asked = await ask(command, secretKey);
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
    await save(asked.next);
    if (op === "read") await keepUp(asked.answer, secretKey).catch(() => {});
    return {
      ...view(),
      ...(asked.link ? { link: asked.link, until: asked.started + FLEET_INVITE_MS } : {}),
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
