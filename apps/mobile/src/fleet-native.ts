import { useFleetSetting, requireFleetSetting } from "./fleet-setting";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import * as SecureStore from "expo-secure-store";
import { File, Paths } from "expo-file-system";
import { relayAddress } from "@milagre/shared/pairing-link";
import { createFleetClient, localFleetRequest, fleetDestinations, FLEET_CHANNEL_TOKEN, type FleetCommand, type FleetState } from "@milagre/shared/fleet";
import { b64url } from "@milagre/shared/relay-crypto";
import { phoneIdentity, phoneRandom } from "./phone-identity";
import { phoneName } from "./phone-name-native";
import { fleetEmptyReason, fleetMembership, fleetRemoved, type FleetEmpty } from "./fleet-choices";

const storageKey = "milagre.fleet.v1";
const removedKey = "milagre.fleet-removed.v1";
const file = () => new File(Paths.document, "fleet-directory.json");
const client = createFleetClient({
  request: localFleetRequest(__DEV__ ? process.env.EXPO_PUBLIC_FLEET_DIRECTORY_URL : undefined),
  random: phoneRandom,
  changed: () => emitFleet(),
  identity: async () => ({
    kind: "phone",
    name: phoneName || "Phone",
    key: b64url((await phoneIdentity()).publicKey),
    host: null,
  }),
  async read() {
    const raw = await SecureStore.getItemAsync(storageKey);
    if (!raw) return null;
    const account = JSON.parse(raw);
    const saved = file();
    let cache;
    try {
      cache = saved.exists ? JSON.parse(await saved.text()) : null;
    } catch {
      cache = null;
    }
    return { ...(cache?.fleet === account.fleet ? cache : {}), ...account };
  },
  async write(input) {
    const { secret, ...cache } = input as { secret?: string; fleet?: string };
    const temp = new File(Paths.document, "fleet-directory.tmp");
    temp.create({ overwrite: true });
    await temp.write(JSON.stringify(cache));
    await temp.move(file(), { overwrite: true });
    if (secret)
      await SecureStore.setItemAsync(storageKey, JSON.stringify({ secret, fleet: cache.fleet }), {
        keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
    else await SecureStore.deleteItemAsync(storageKey);
  },
});
export type FleetView = { state: FleetState; removed: boolean };
const stateListeners = new Set<() => void>();
const OFF: FleetView = { state: { fleet: null, snapshot: null, checked: 0, excluded: [], migrated: [] }, removed: false };
let current = OFF;
let removedLoad: Promise<void> | null = null;
function emitFleet(change: Partial<FleetView> = {}) {
  current = { state: client.view(), removed: current.removed, ...change };
  for (const listener of stateListeners) listener();
}
function loadRemoved() {
  removedLoad ??= SecureStore.getItemAsync(removedKey).then(
    (saved) => {
      if (saved === "1" && !current.removed) emitFleet({ removed: true });
    },
    () => {},
  );
  return removedLoad;
}
async function setRemoved(removed: boolean) {
  await loadRemoved();
  if (current.removed === removed) return;
  emitFleet({ removed });
  await (
    removed
      ? SecureStore.setItemAsync(removedKey, "1", { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY })
      : SecureStore.deleteItemAsync(removedKey)
  ).catch(() => {});
}

export async function fleetCommand(input: FleetCommand) {
  requireFleetSetting(FLEET_CHANNEL_TOKEN);
  const before = client.view();
  try {
    const next = await client.command(input);
    if (["join", "create", "forget", "leave"].includes(input.op)) await setRemoved(false);
    if (input.op !== "local") await publishHosts();
    return next;
  } catch (error) {
    if (input.op === "read" && fleetRemoved(before, error as { status?: number })) await setRemoved(true);
    if (input.op !== "local") await publishHosts().catch(() => {});
    throw error;
  }
}

/** This device's Fleet state as the directory last answered, and whether an admin removed it; nothing while Fleet is off. */
export function useFleetState(): FleetView {
  const [enabled] = useFleetSetting();
  useEffect(() => {
    if (!enabled) return;
    void loadRemoved();
    void fleetCommand({ op: "local" }).catch(() => {});
  }, [enabled]);
  const view = useSyncExternalStore(
    (listener) => {
      stateListeners.add(listener);
      return () => {
        stateListeners.delete(listener);
      };
    },
    () => current,
  );
  return enabled ? view : OFF;
}

/** Reads the directory every `ms` while the app is in front, for screens that show requests and members live. */
export function useFleetPoll(ms: number, active: boolean) {
  const [enabled] = useFleetSetting();
  useEffect(() => {
    if (!enabled || !active) return;
    const read = () => {
      if (AppState.currentState !== "active") return;
      void fleetCommand({ op: "local" })
        .then((local) => (local.fleet ? fleetCommand({ op: "read" }) : undefined))
        .catch(() => {});
    };
    read();
    const timer = setInterval(read, ms);
    return () => clearInterval(timer);
  }, [enabled, active, ms]);
}

const listeners = new Set<() => void>();
let hostSignature = "";
function onFleetHosts(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export async function fleetHosts() {
  if (!(await useFleetSetting.load())) return [];
  const state = await client.command({ op: "local" });
  if (!useFleetSetting.get()) return [];
  return fleetDestinations(state).flatMap((m) =>
    m.host
      ? [
          {
            id: relayAddress(m.host.hostId),
            address: relayAddress(m.host.hostId),
            token: FLEET_CHANNEL_TOKEN,
            relay: m.host,
            name: m.name,
            lastUsed: 0,
          },
        ]
      : [],
  );
}
export async function fleetStatus() {
  if (!(await useFleetSetting.load())) return "none";
  const state = await client.command({ op: "local" });
  return fleetMembership(useFleetSetting.get(), state);
}
async function fleetEmpty() {
  if (!(await useFleetSetting.load())) return null;
  const state = await client.command({ op: "local" });
  return fleetEmptyReason(useFleetSetting.get(), state);
}
async function publishHosts() {
  const signature = JSON.stringify([await fleetStatus(), await fleetEmpty(), await fleetHosts()]);
  if (signature === hostSignature) return;
  hostSignature = signature;
  for (const listener of listeners) listener();
}
async function refreshFleet() {
  const local = await client.command({ op: "local" });
  if (local.fleet && useFleetSetting.get()) await fleetCommand({ op: "read" });
}

export function useRefreshFleet(loadHosts: () => Promise<unknown>) {
  const [enabled] = useFleetSetting();
  useEffect(() => {
    void loadHosts().catch(() => {});
    if (!enabled) return;
    const off = onFleetHosts(() => {
      void loadHosts().catch(() => {});
    });
    const refresh = () => void refreshFleet().catch(() => {});
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => {
      off();
      clearInterval(timer);
    };
  }, [loadHosts, enabled]);
}

export function useFleetEmpty() {
  const [enabled] = useFleetSetting();
  const [reason, setReason] = useState<FleetEmpty | null>(null);
  useEffect(() => {
    const load = () => void fleetEmpty().then(setReason, () => setReason(null));
    load();
    return onFleetHosts(load);
  }, [enabled]);
  return reason;
}
