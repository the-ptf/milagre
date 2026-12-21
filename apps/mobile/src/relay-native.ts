import { FLEET_CHANNEL_TOKEN } from "@milagre/shared/fleet";
import { requireFleetSetting } from "./fleet-setting";
import { randomUUID } from "expo-crypto";
import { AppState } from "react-native";
import * as Network from "expo-network";
import { Directory, File, Paths } from "expo-file-system";
import { createRelayTransport, type ResumableRelayTransport } from "./relay-transport";
import { openBody } from "./native-cipher";
import { phoneIdentity, phoneRandom } from "./phone-identity";
import { phoneName } from "./phone-name-native";
import type { RelayRuntime } from "./client";
import { lanRoutes } from "./routes-native";
import { pairingApprovals } from "./pairing-approval";

const open = new Map<string, { pairing: string; token: string; transport: ResumableRelayTransport }>();
let backgrounded = AppState.currentState === "background";

AppState.addEventListener("change", (state) => {
  if (state === "background") {
    backgrounded = true;
    return;
  }
  if (state !== "active" || !backgrounded) return;
  backgrounded = false;
  resumeAll();
});
Network.addNetworkStateListener(() => {
  if (AppState.currentState === "active") resumeAll();
});

function resumeAll() {
  for (const { transport } of open.values()) void transport.resume().catch(() => {});
}

const folder = () => new Directory(Paths.cache, "relay-media");

export function pauseFleetTransports() {
  for (const [id, entry] of open) if (entry.token === FLEET_CHANNEL_TOKEN) relayRuntime.forget(id);
  lanRoutes.forgetFleet();
}

/** The phone's side of the relay: its Keychain key, native randomness and the image cache folder. */
export const relayRuntime: RelayRuntime & { forget(hostId: string): void } = {
  randomUUID,
  async transport({ relay, token }) {
    let identity;
    try {
      identity = await phoneIdentity();
    } catch {
      throw new Error("Could not read this phone's pairing key. Unlock your phone and try again.");
    }
    requireFleetSetting(token);
    const pairing = JSON.stringify([relay.url, relay.direct, relay.key, token]);
    const current = open.get(relay.hostId);
    if (current?.pairing === pairing) return current.transport;
    current?.transport.close();
    const transport = createRelayTransport({
      relay: relay.url,
      direct: relay.direct,
      hostId: relay.hostId,
      key: relay.key,
      token,
      identity,
      random: phoneRandom,
      openBody,
      name: phoneName,
      onPending: (code) => pairingApprovals.set(relay.hostId, code),
    });
    open.set(relay.hostId, { pairing, token, transport });
    return transport;
  },
  forget(hostId) {
    open.get(hostId)?.transport.close();
    open.delete(hostId);
  },
  lan: (host) => lanRoutes.view(host),
  files: {
    async find(name) {
      const file = new File(folder(), name);
      return file.exists ? file.uri : null;
    },
    async write(name, bytes) {
      const dir = folder();
      dir.create({ idempotent: true, intermediates: true });
      const file = new File(dir, name);
      await file.write(bytes);
      return file.uri;
    },
  },
};
