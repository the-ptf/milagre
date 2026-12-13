import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { afterFirstUnlockStorage, cacheSecureStore, PAIRING_KEYCHAIN_KEYS } from "./secure-store-keys.ts";
import { createHostsStore } from "./hosts-store.ts";

type Access = "when_unlocked" | "after_first_unlock";

function fakeKeychain(initial: Record<string, { value: string; access: Access }> = {}) {
  const items = new Map<string, { value: string; access: Access }>(Object.entries(initial));
  let locked = false;
  const writes: string[] = [];
  return {
    items,
    writes,
    setLocked(next: boolean) {
      locked = next;
    },
    storage: {
      async getItemAsync(key: string) {
        const entry = items.get(key);
        if (!entry) return null;
        if (locked && entry.access === "when_unlocked") throw new Error("errSecInteractionNotAllowed");
        return entry.value;
      },
      async setItemAsync(key: string, value: string) {
        writes.push(key);
        items.set(key, { value, access: "after_first_unlock" });
      },
      async deleteItemAsync(key: string) {
        items.delete(key);
      },
    },
  };
}

test("existing WHEN_UNLOCKED pairing keys fail while locked, upgrade once when unlocked, and read while locked after restart", async () => {
  const keychain = fakeKeychain(Object.fromEntries(PAIRING_KEYCHAIN_KEYS.map((key) => [key, { value: `val:${key}`, access: "when_unlocked" as const }])));
  const store = afterFirstUnlockStorage(keychain.storage);

  keychain.setLocked(true);
  await assert.rejects(store.getItemAsync("milagre.phone-key.v1"), /errSecInteractionNotAllowed/);
  assert.equal(keychain.writes.length, 0);

  keychain.setLocked(false);
  for (const key of PAIRING_KEYCHAIN_KEYS) {
    assert.equal(await store.getItemAsync(key), `val:${key}`);
    assert.equal(keychain.items.get(key)?.access, "after_first_unlock");
  }

  const writesAfterMigration = keychain.writes.length;
  const restarted = afterFirstUnlockStorage(keychain.storage);
  keychain.setLocked(true);
  for (const key of PAIRING_KEYCHAIN_KEYS) {
    assert.equal(await restarted.getItemAsync(key), `val:${key}`);
  }
  assert.equal(keychain.writes.length, writesAfterMigration);
});

test("transient migration write failure still returns the read value and retries on the next launch", async () => {
  const keychain = fakeKeychain({
    "milagre.phone-key.v1": { value: "secret-key", access: "when_unlocked" },
  });
  let failOnce = true;
  const flaky = afterFirstUnlockStorage({
    ...keychain.storage,
    async setItemAsync(key, value) {
      if (failOnce && key === "milagre.phone-key.v1") {
        failOnce = false;
        throw new Error("transient keychain error");
      }
      await keychain.storage.setItemAsync(key, value);
    },
  });

  assert.equal(await flaky.getItemAsync("milagre.phone-key.v1"), "secret-key");
  assert.equal(keychain.items.get("milagre.phone-key.v1")?.access, "when_unlocked");

  const nextLaunch = afterFirstUnlockStorage(keychain.storage);
  assert.equal(await nextLaunch.getItemAsync("milagre.phone-key.v1"), "secret-key");
  assert.equal(keychain.items.get("milagre.phone-key.v1")?.access, "after_first_unlock");
});

test("concurrent setItemAsync and deleteItemAsync are never overwritten by an in-flight migration read", async () => {
  const keychain = fakeKeychain({
    "milagre.hosts.v1": { value: "old-hosts", access: "when_unlocked" },
    "milagre.fleet.v1": { value: "old-fleet", access: "when_unlocked" },
  });
  let releaseHostsRead!: () => void;
  let releaseFleetRead!: () => void;
  const hostsGate = new Promise<void>((resolve) => {
    releaseHostsRead = resolve;
  });
  const fleetGate = new Promise<void>((resolve) => {
    releaseFleetRead = resolve;
  });

  const store = afterFirstUnlockStorage({
    ...keychain.storage,
    async getItemAsync(key) {
      if (key === "milagre.hosts.v1") await hostsGate;
      if (key === "milagre.fleet.v1") await fleetGate;
      return keychain.storage.getItemAsync(key);
    },
  });

  const readingHosts = store.getItemAsync("milagre.hosts.v1");
  const writingHosts = store.setItemAsync("milagre.hosts.v1", "new-hosts");
  releaseHostsRead();
  await Promise.all([readingHosts, writingHosts]);
  assert.equal(keychain.items.get("milagre.hosts.v1")?.value, "new-hosts");
  assert.equal(keychain.items.get("milagre.hosts.v1")?.access, "after_first_unlock");

  const readingFleet = store.getItemAsync("milagre.fleet.v1");
  const deletingFleet = store.deleteItemAsync("milagre.fleet.v1");
  releaseFleetRead();
  await Promise.all([readingFleet, deletingFleet]);
  assert.equal(keychain.items.has("milagre.fleet.v1"), false);
});

test("unwatched keys pass through without touching the migration marker, and cached hosts store skips writes once migrated", async () => {
  const keychain = fakeKeychain();
  const store = afterFirstUnlockStorage(keychain.storage);

  await store.setItemAsync("milagre.project-order.v1.abc", "[]");
  assert.equal(await store.getItemAsync("milagre.project-order.v1.abc"), "[]");
  assert.equal(keychain.items.has("milagre.keychain-after-first-unlock.v1"), false);

  const hostsStore = createHostsStore(cacheSecureStore(store), () => 1);
  const token = "a".repeat(64);
  await hostsStore.save({ name: "Mac", address: "https://mac.example.com", token });
  const writesAfterSave = keychain.writes.length;

  const reopened = createHostsStore(cacheSecureStore(afterFirstUnlockStorage(keychain.storage)), () => 2);
  keychain.setLocked(true);
  assert.equal((await reopened.list()).length, 1);
  assert.equal(keychain.writes.length, writesAfterSave);
});

test("native pairing modules store keys with AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY via pairingStorage", () => {
  const pairingStorageSource = readFileSync(new URL("./pairing-storage.ts", import.meta.url), "utf8");
  assert.match(pairingStorageSource, /AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY/);
  assert.doesNotMatch(pairingStorageSource, /WHEN_UNLOCKED/);

  for (const file of ["./phone-identity.ts", "./hosts-native.ts", "./fleet-native.ts", "./fleet-setting.ts", "./use-orchestrator-client.ts"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.match(source, /pairingStorage/, `${file} should use pairingStorage`);
    assert.doesNotMatch(source, /WHEN_UNLOCKED/, `${file} should not write pairing keys with WHEN_UNLOCKED`);
  }
});
