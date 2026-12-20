import assert from "node:assert/strict";
import { test } from "node:test";
import { FLEET_CHANNEL_TOKEN, FLEET_LEASE_MS } from "@milagre/shared/fleet";
import {
  answeredElsewhere,
  applyFleetChoices,
  canInvite,
  countdown,
  createFleetChoices,
  createSavedHosts,
  fleetCardDetail,
  fleetEmptyReason,
  fleetMembership,
  fleetMemberFor,
  fleetNode,
  fleetRemoved,
  isFleetHost,
  joinOutcome,
  unpairedFleetHosts,
} from "./fleet-choices.ts";
import { createHostsStore, type SavedHost } from "./hosts-store.ts";

function memory() {
  const disk = new Map<string, string>();
  return {
    getItemAsync: async (key: string) => disk.get(key) ?? null,
    setItemAsync: async (key: string, value: string) => void disk.set(key, value),
    deleteItemAsync: async (key: string) => void disk.delete(key),
  };
}

test("Fleet computers keep a phone's rename, Show Chats and Forget until the computer is opened again", async () => {
  const disk = new Map<string, string>();
  const choices = createFleetChoices({ getItemAsync: async (key) => disk.get(key) ?? null, setItemAsync: async (key, value) => void disk.set(key, value) });
  const studio = { id: "relay:studio", name: "Studio", address: "relay:studio", token: "t", lastUsed: 0 } as SavedHost;
  await choices.update(studio.id, { name: "Lab" });
  await choices.update(studio.id, { hidden: true });
  assert.deepEqual(applyFleetChoices([studio], await choices.read()), [{ ...studio, name: "Lab", hidden: true }]);
  await choices.update(studio.id, { forgotten: true });
  assert.deepEqual(applyFleetChoices([studio], await choices.read()), []);
  await choices.update(studio.id, { forgotten: false, hidden: false });
  assert.deepEqual(applyFleetChoices([studio], await choices.read()), [{ ...studio, name: "Lab" }]);
});

test("a computer paired directly is listed once, even when the pairing is by local-network address only", () => {
  const hostId = "h".repeat(22);
  const relay = { hostId, key: "k".repeat(43), url: "wss://relay.example" } as SavedHost["relay"];
  const fleet = { id: "relay:" + hostId, name: "Studio", address: "relay:" + hostId, token: "t", relay, lastUsed: 0 } as SavedHost;
  const other = { ...fleet, id: "relay:other", address: "relay:other", relay: { ...relay!, hostId: "o".repeat(22) } } as SavedHost;
  const lanOnly = {
    id: "http://192.168.1.4:4321",
    name: "Studio",
    address: "http://192.168.1.4:4321",
    token: "a".repeat(64),
    routes: { lan: { hostId, key: "k".repeat(43), endpoints: ["ws://192.168.1.4:4321"], learnedAt: 1 } },
    lastUsed: 1,
  } as SavedHost;
  assert.deepEqual(unpairedFleetHosts([fleet, other], [lanOnly]), [other]);
  assert.deepEqual(unpairedFleetHosts([fleet, other], [{ ...lanOnly, routes: undefined }]), [fleet, other]);
});

test("forgetting the direct pairing of a computer the phone also reaches through its Fleet keeps the Fleet computer listed", async () => {
  const storage = memory();
  const paired = createHostsStore(storage);
  const relay = { hostId: "h".repeat(22), key: "k".repeat(43), url: "wss://relay.example" };
  const direct = await paired.save({ name: "Studio", address: "relay://" + relay.hostId, token: "a".repeat(64), relay });
  const fleet = { id: direct.id, name: "Studio", address: direct.address, token: FLEET_CHANNEL_TOKEN, relay: direct.relay, lastUsed: 0 } as SavedHost;
  const hosts = createSavedHosts(paired, async () => [fleet], createFleetChoices(storage));
  assert.deepEqual(
    (await hosts.list()).map((host) => host.token),
    ["a".repeat(64)],
  );
  await hosts.forget(direct.id);
  assert.deepEqual(await hosts.list(), [fleet]);
  await hosts.forget(fleet.id);
  assert.deepEqual(await hosts.list(), []);
});

test("a phone counts as a Fleet member only while Fleet is on and the directory lists it", () => {
  const now = 10 * FLEET_LEASE_MS;
  const listed = { fleet: "f", snapshot: { me: "p", revision: 1, members: [], requests: [] }, checked: now - 1000 };
  assert.equal(fleetMembership(true, listed, now), "member");
  assert.equal(fleetMembership(false, listed, now), "none");
  assert.equal(fleetMembership(true, { ...listed, checked: now - FLEET_LEASE_MS }, now), "checking");
  assert.equal(fleetMembership(true, { ...listed, snapshot: null }, now), "none");
  assert.equal(fleetMembership(true, { fleet: null, snapshot: null, checked: 0 }, now), "none");
  assert.equal(fleetMembership(true, { ...listed, snapshot: { pending: true, code: "123456", until: now + 1 } }, now), "none");
});

test("an empty Fleet home says why: no computers, none sharing Projects, or none in this device's scope", () => {
  const now = 10 * FLEET_LEASE_MS;
  const key = "k".repeat(43);
  const phone = { id: "p", name: "Phone", kind: "phone", key, host: null, role: "member", access: "chats", scope: "all" };
  const studio = { id: "c1", name: "Studio", kind: "computer", key, host: null, role: "admin", access: "full", scope: "all" };
  const sharing = { ...studio, id: "c2", name: "Lab", host: { hostId: "h".repeat(22) } };
  const state = (members: unknown[]) =>
    ({ fleet: "f", snapshot: { me: "p", revision: 1, members, requests: [] }, checked: now - 1000 }) as Parameters<typeof fleetEmptyReason>[1];
  assert.equal(fleetEmptyReason(true, state([phone]), now), "no-computers");
  assert.equal(fleetEmptyReason(true, state([phone, studio]), now), "not-sharing");
  assert.equal(fleetEmptyReason(true, state([phone, studio, sharing]), now), null);
  assert.equal(fleetEmptyReason(true, state([{ ...phone, scope: ["c1"] }, studio, sharing]), now), "out-of-scope");
  assert.equal(fleetEmptyReason(false, state([phone]), now), null);
  assert.equal(fleetEmptyReason(true, { ...state([phone]), checked: now - FLEET_LEASE_MS }, now), null);
});

const fleetKey = "k".repeat(43);
const phoneMember = { id: "p", name: "Phone", kind: "phone", key: fleetKey, host: null, role: "member", access: "chats", scope: "all" } as const;
const studioMember = {
  id: "c1",
  name: "Studio",
  kind: "computer",
  key: fleetKey,
  host: { hostId: "h".repeat(22), key: fleetKey, url: "wss://relay.example" },
  role: "admin",
  access: "full",
  scope: "all",
} as const;
const directory = (members: unknown[], requests: unknown[] = []) =>
  ({ fleet: "f", snapshot: { me: "p", revision: 1, members, requests }, checked: 1 }) as unknown as Parameters<typeof joinOutcome>[0] & {
    snapshot: Parameters<typeof fleetCardDetail>[0];
  };

test("a join is waiting until the directory lists this phone, denied when refused in time and expired after the code runs out", () => {
  const until = 1_000;
  const pending = { fleet: "f", snapshot: { pending: true, code: "123456", until }, checked: 0 } as unknown as Parameters<typeof joinOutcome>[0];
  assert.equal(joinOutcome(pending, null, until, 500), "waiting");
  assert.equal(joinOutcome(pending, null, until, until), "expired");
  assert.equal(joinOutcome(directory([phoneMember, studioMember]), null, until, 2_000), "allowed");
  assert.equal(joinOutcome({ fleet: "f", snapshot: null, checked: 0 } as unknown as Parameters<typeof joinOutcome>[0], { status: 403 }, until, 500), "denied");
  assert.equal(
    joinOutcome({ fleet: "f", snapshot: null, checked: 0 } as unknown as Parameters<typeof joinOutcome>[0], { status: 403 }, until, until + 1),
    "expired",
  );
  assert.equal(joinOutcome(pending, { status: 500 }, until, 500), "waiting");
});

test("a phone was removed only when the relay refuses it after the directory listed it", () => {
  assert.equal(fleetRemoved(directory([phoneMember, studioMember]), { status: 403 }), true);
  assert.equal(fleetRemoved(directory([phoneMember, studioMember]), { status: 502 }), false);
  assert.equal(fleetRemoved(directory([studioMember]), { status: 403 }), false);
  assert.equal(
    fleetRemoved({ fleet: "f", snapshot: { pending: true, code: "1", until: 1 }, checked: 0 } as unknown as Parameters<typeof fleetRemoved>[0], {
      status: 403,
    }),
    false,
  );
});

test("the Fleet card counts members and names this phone's role, and a countdown reads m:ss", () => {
  assert.equal(fleetCardDetail(directory([phoneMember, studioMember]).snapshot), "2 members · you're a member");
  assert.equal(fleetCardDetail(directory([{ ...phoneMember, role: "admin" }]).snapshot), "1 member · you're an admin");
  assert.equal(fleetCardDetail(directory([{ ...phoneMember, role: "approver" }, studioMember]).snapshot), "2 members · you approve joins");
  assert.equal(countdown(272_000), "4:32");
  assert.equal(countdown(59_001), "1:00");
  assert.equal(countdown(-5), "0:00");
});

test("a join request that leaves the directory unanswered here was answered on another computer, unless it ran out", () => {
  const ipad = { id: "q", name: "Ana's iPad", kind: "phone", key: fleetKey, host: null };
  const pixel = { id: "r", name: "Pixel", kind: "phone", key: fleetKey, host: null };
  const before = [
    { member: ipad, code: "111111", until: 5_000 },
    { member: pixel, code: "222222", until: 5_000 },
  ] as Parameters<typeof answeredElsewhere>[0];
  const allowedThere = directory([phoneMember, { ...ipad, role: "member", access: "chats", scope: "all" }]).snapshot;
  assert.deepEqual(answeredElsewhere(before, allowedThere, new Set(), 1_000), [
    { id: "q", name: "Ana's iPad", allowed: true },
    { id: "r", name: "Pixel", allowed: false },
  ]);
  assert.deepEqual(answeredElsewhere(before, allowedThere, new Set(["q:111111", "r:222222"]), 1_000), []);
  assert.deepEqual(
    answeredElsewhere(before, allowedThere, new Set(["q:999999", "r:222222"]), 1_000),
    [{ id: "q", name: "Ana's iPad", allowed: true }],
    "an answer to an earlier request by the same device doesn't cover a new one",
  );
  assert.deepEqual(
    answeredElsewhere(before.slice(0, 1), directory([phoneMember], [{ ...before[0]!, code: "999999" }]).snapshot, new Set(), 1_000),
    [{ id: "q", name: "Ana's iPad", allowed: false }],
    "a new request from the same device doesn't hide the answer to the old one",
  );
  assert.deepEqual(answeredElsewhere(before, directory([phoneMember], [before[1]]).snapshot, new Set(), 6_000), []);
});

test("a Fleet map node is in use, standby, connecting or offline with its route", () => {
  const host = { id: "relay:studio", name: "Studio", address: "relay:studio", token: FLEET_CHANNEL_TOKEN, relay: studioMember.host, lastUsed: 0 } as SavedHost;
  const now = 10 * 60_000;
  assert.deepEqual(fleetNode(host, "online", { inUse: true, lan: true, address: "192.168.1.20" }, now), {
    id: host.id,
    name: "Studio",
    kind: "desktop",
    state: "active",
    route: "LAN",
    detail: "In use now",
    direction: "out",
    connecting: false,
  });
  const tailnet = fleetNode(host, "online", { inUse: false, lan: true, address: "100.107.136.115" }, now);
  assert.deepEqual([tailnet.state, tailnet.route, tailnet.detail], ["standby", "Tailscale", "Online"]);
  const relay = fleetNode(host, "online", { inUse: false, lan: false, address: null }, now);
  assert.equal(relay.route, "relay.example");
  const checking = fleetNode(host, "checking", { inUse: false, lan: false, address: null }, now);
  assert.deepEqual([checking.state, checking.connecting, checking.detail], ["standby", true, "Connecting…"]);
  const offline = fleetNode(host, "offline", { inUse: false, lan: false, address: null, lastSeen: now - 5 * 60_000 }, now);
  assert.deepEqual([offline.state, offline.route, offline.detail], ["offline", "Offline", "Seen 5m ago"]);
  assert.equal(fleetMemberFor(directory([phoneMember, studioMember]).snapshot, host)?.id, "c1");
  assert.equal(fleetMemberFor(directory([phoneMember]).snapshot, host), null);
});

test("only admins and approvers invite devices, and only Fleet destinations count as Fleet computers", () => {
  assert.equal(canInvite({ ...phoneMember, role: "admin" }), true);
  assert.equal(canInvite({ ...phoneMember, role: "approver" }), true);
  assert.equal(canInvite(phoneMember), false);
  assert.equal(canInvite(null), false);
  assert.equal(isFleetHost({ token: FLEET_CHANNEL_TOKEN }), true);
  assert.equal(isFleetHost({ token: "a".repeat(64) }), false);
});
