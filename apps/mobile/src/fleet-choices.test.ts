import assert from "node:assert/strict";
import { test } from "node:test";
import { applyFleetChoices, createFleetChoices, unpairedFleetHosts } from "./fleet-choices.ts";
import type { SavedHost } from "./hosts-store.ts";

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
