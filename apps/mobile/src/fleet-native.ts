import { useFleetSetting, requireFleetSetting } from "./fleet-setting";
import { useEffect, useState } from "react";
import * as SecureStore from "expo-secure-store";
import { File, Paths } from "expo-file-system";
import { relayAddress } from "@milagre/shared/pairing-link";
import { createFleetClient, localFleetRequest, fleetDestinations, FLEET_CHANNEL_TOKEN, type FleetCommand } from "@milagre/shared/fleet";
import { b64url } from "@milagre/shared/relay-crypto";
import { phoneIdentity, phoneRandom } from "./phone-identity";
import { phoneName } from "./phone-name-native";
import { fleetEmptyReason, fleetMembership, type FleetEmpty } from "./fleet-choices";

const storageKey = "milagre.fleet.v1";
const file = () => new File(Paths.document, "fleet-directory.json");
const client = createFleetClient({
  request: localFleetRequest(__DEV__ ? process.env.EXPO_PUBLIC_FLEET_DIRECTORY_URL : undefined),
  random: phoneRandom,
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
export async function fleetCommand(input: FleetCommand) {
  requireFleetSetting(FLEET_CHANNEL_TOKEN);
  const next = await client.command(input);
  if (input.op !== "local") await publishHosts();
  return next;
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
export async function fleetEmpty() {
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
  if (local.fleet && useFleetSetting.get())
    try {
      await client.command({ op: "read" });
    } finally {
      await publishHosts();
    }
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
