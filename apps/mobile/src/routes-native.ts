import { FLEET_CHANNEL_TOKEN } from "@milagre/shared/fleet";
import { requireFleetSetting } from "./fleet-setting";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import * as Network from "expo-network";
import { b64url } from "@milagre/shared/relay-crypto";
import { closingWhenIdle, createRelayTransport, type ResumableRelayTransport } from "./relay-transport";
import { openBody } from "./native-cipher";
import { phoneIdentity, phoneRandom } from "./phone-identity";
import { phoneName } from "./phone-name-native";
import { createRouteSupervisor, PROBE_TIMEOUT, type RouteSupervisor } from "./routes";
import { lanRouteFromAnswer, type LanRoute } from "./lan-route";
import { savedHosts } from "./hosts-native";
import type { Client, RelayLink, RouteView } from "./client";

const CHECK_EVERY = 60_000;
type Entry = { token: string; lan: LanRoute | undefined; supervisor: RouteSupervisor };
const entries = new Map<string, Entry>();

async function probe(endpoint: string, hostId: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT);
  try {
    const response = await fetch(`${endpoint.replace(/^ws:/, "http:")}/v1/hello`, { signal: controller.signal });
    if (!response.ok) return false;
    const body = (await response.json()) as { v?: unknown; hostId?: unknown };
    return body?.v === 1 && body.hostId === hostId;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function entry(id: string, token: string): Entry {
  const found = entries.get(id);
  if (found) {
    found.token = token;
    return found;
  }
  const created = { token, lan: undefined } as Entry;
  created.supervisor = createRouteSupervisor({
    lan: () => created.lan,
    probe,
    async openLan(endpoint, lan, onLost) {
      const identity = await phoneIdentity();
      requireFleetSetting(created.token);
      const transport = createRelayTransport({
        relay: endpoint,
        hostId: lan.hostId,
        key: lan.key,
        token: created.token,
        identity,
        random: phoneRandom,
        openBody,
        name: phoneName,
        onLost,
        waitForApproval: false,
      });
      try {
        await transport.ready();
      } catch (error) {
        transport.close();
        throw error;
      }
      return closingWhenIdle(transport);
    },
  });
  entries.set(id, created);
  return created;
}

export const lanRoutes = {
  view(host: { id: string; token: string }): RouteView {
    const { supervisor } = entry(host.id, host.token);
    return {
      current: () => {
        requireFleetSetting(host.token);
        const route = supervisor.current();
        return route.kind === "lan" ? route.transport : null;
      },
      subscribe: (listener) => supervisor.subscribe(() => listener()),
    };
  },
  set(id: string, token: string, lan: LanRoute | undefined) {
    const found = entry(id, token);
    found.lan = lan;
    void found.supervisor.check();
  },
  kind: (id: string): "lan" | "remote" => (entries.get(id)?.supervisor.current().kind === "lan" ? "lan" : "remote"),
  address(id: string): string | null {
    const route = entries.get(id)?.supervisor.current();
    if (route?.kind !== "lan") return null;
    try {
      return new URL(route.endpoint).hostname.replace(/^\[|\]$/g, "") || null;
    } catch {
      return null;
    }
  },
  subscribe(id: string, listener: () => void) {
    return entry(id, entries.get(id)?.token ?? "").supervisor.subscribe(() => listener());
  },
  forgetFleet() {
    for (const [id, found] of entries) if (found.token === FLEET_CHANNEL_TOKEN) lanRoutes.forget(id);
  },
  forget(id: string) {
    entries.get(id)?.supervisor.close();
    entries.delete(id);
  },
  checkAll() {
    for (const found of entries.values()) void found.supervisor.check();
  },
};

export async function learnRoutes(client: Client, host: { token: string; relay?: RelayLink }) {
  const identity = await phoneIdentity();
  let answer: unknown;
  try {
    answer = await client.call("phone:routes", [{ phoneKey: b64url(identity.publicKey) }]);
  } catch {
    return;
  }
  let lan = lanRouteFromAnswer(answer, Date.now());
  if (lan && host.relay && (lan.key !== host.relay.key || lan.hostId !== host.relay.hostId)) lan = undefined;
  await savedHosts.learn(client.url, lan);
  lanRoutes.set(client.url, host.token, lan);
}

async function resume(found: Entry) {
  const current = found.supervisor.current();
  if (current.kind === "lan") await (current.transport as ResumableRelayTransport).resume().catch(() => {});
  await found.supervisor.check().catch(() => {});
}

let backgrounded = AppState.currentState === "background";
AppState.addEventListener("change", (state) => {
  if (state === "background") {
    backgrounded = true;
    return;
  }
  if (state !== "active") return;
  if (!backgrounded) return lanRoutes.checkAll();
  backgrounded = false;
  for (const found of entries.values()) void resume(found);
});
Network.addNetworkStateListener(() => lanRoutes.checkAll());
setInterval(() => {
  if (AppState.currentState === "active") lanRoutes.checkAll();
}, CHECK_EVERY);

export function useReachableHost(id: string | null | undefined): string | null {
  return useSyncExternalStore(
    (listener) => (id ? lanRoutes.subscribe(id, listener) : () => {}),
    () => (id ? lanRoutes.address(id) : null),
  );
}
