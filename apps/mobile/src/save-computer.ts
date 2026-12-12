import { FLEET_CHANNEL_TOKEN } from "@milagre/shared/fleet";
import type { HostLink } from "./session";
import { savedHosts } from "./hosts-native";

export async function saveComputer(host: HostLink, address: string, name: string) {
  if (host.token === FLEET_CHANNEL_TOKEN) return;
  try {
    await savedHosts.save({
      name,
      address,
      token: host.token.trim(),
      access: host.access,
      relay: host.relay,
    });
  } catch {
    throw new Error("Could not save this computer on your device. Try pairing again.");
  }
}
