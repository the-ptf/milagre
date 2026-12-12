import assert from "node:assert/strict";
import { test } from "node:test";
import { applyFleetChoices, createFleetChoices } from "./fleet-choices.ts";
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
