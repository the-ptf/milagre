import assert from "node:assert/strict";
import { test } from "node:test";
import { FLEET_CHANNEL_TOKEN, FLEET_LEASE_MS } from "@milagre/shared/fleet";
import { applyFleetChoices, createFleetChoices, createSavedHosts, fleetEmptyReason, fleetMembership, unpairedFleetHosts } from "./fleet-choices.ts";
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
