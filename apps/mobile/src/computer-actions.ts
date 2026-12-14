import { AppState } from "react-native";
import { machineKindOf } from "@milagre/shared/computer-map";
import { outbox } from "./outbox";
import { createClient } from "./client";
import { nativeActivity } from "./live-activity-native";
import { savedHosts } from "./hosts-native";
import { fleetHosts } from "./fleet-native";
import { FLEET_CHANNEL_TOKEN } from "@milagre/shared/fleet";
import { confirmSheet } from "./confirm-store";
import { relayRuntime } from "./relay-native";
import { lanRoutes } from "./routes-native";
import { seenAgo } from "./seen-ago";
import type { SavedHost } from "./hosts-store";
import type { usePush } from "./push";
import type { useSession } from "./session";
import { promptText } from "./text-prompt";
import { probeReach, type Reachability } from "./reachability";

export type { Reachability } from "./reachability";

let departures = 0;
AppState.addEventListener("change", (state) => {
  if (state === "background") departures++;
});

export function pingComputer(host: SavedHost): Promise<Reachability> {
  const client = createClient(host, fetch, 5000, relayRuntime);
  return probeReach(() => client.call("daemon:status"), { departures: () => departures, foreground: () => AppState.currentState === "active" });
}

export const isDesktopComputer = (name: string) => machineKindOf(name) === "desktop";

export function routeLabel(host: SavedHost, reachability: Reachability): string {
  if (reachability === "online" && lanRoutes.kind(host.id) === "lan") return "Local network";
  return host.relay ? host.relay.url.replace(/^wss:\/\//, "") : host.address.replace(/^https?:\/\//, "");
}

export function statusLine(host: SavedHost, reachability: Reachability, now = Date.now()): string {
  if (reachability === "online") return `Connected · ${routeLabel(host, reachability)}`;
  if (reachability === "checking") return "Checking…";
  const seen = seenAgo(host.lastUsed, now);
  return seen ? `Offline · ${seen}` : "Offline";
}

type Session = Pick<ReturnType<typeof useSession>, "cancelNavigation" | "client" | "disconnect">;
type Push = Pick<ReturnType<typeof usePush>, "forget">;

export function forgetComputer(
  host: SavedHost,
  { session, push, onForgotten, onError }: { session: Session; push: Push; onForgotten?: () => unknown; onError: (message: string) => void },
) {
  const waiting = outbox.getSnapshot().items.filter((item) => item.computerId === host.id && item.status !== "sent");
  const discarded = waiting.length
    ? ` ${waiting.length === 1 ? "1 message" : `${waiting.length} messages`} waiting on this device for it will be discarded.`
    : "";
  const hostIds = new Set([host.relay?.hostId, host.routes?.lan?.hostId].filter(Boolean));
  void fleetHosts()
    .catch(() => [])
    .then((fleet) => host.token !== FLEET_CHANNEL_TOKEN && fleet.some((shared) => shared.relay && hostIds.has(shared.relay.hostId)))
    .then((kept) =>
      confirmSheet(
        `Forget ${host.name}?`,
        `${kept ? "Your Fleet still reaches it, so it stays listed through the Fleet." : "You will need to scan its code again to reconnect."}${discarded}`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Forget",
            style: "destructive",
            onPress: () => {
              session.cancelNavigation();
              if (session.client?.url === host.address) session.disconnect();
              const forget = async () => {
                try {
                  await Promise.all(waiting.map((item) => outbox.remove(item.id)));
                  await push.forget(host);
                  await nativeActivity?.endAsync(host.id);
                  await savedHosts.forget(host.id);
                  if (host.relay) relayRuntime.forget(host.relay.hostId);
                  lanRoutes.forget(host.id);
                  await onForgotten?.();
                } catch (e) {
                  onError((e as Error).message);
                }
              };
              void forget();
            },
          },
        ],
      ),
    );
}

export function renameComputer(host: SavedHost, { onRenamed, onError }: { onRenamed?: () => unknown; onError: (message: string) => void }) {
  const save = async (name: string) => {
    try {
      await savedHosts.rename(host.id, name);
      await onRenamed?.();
    } catch (e) {
      onError((e as Error).message);
    }
  };
  void promptText("Rename computer", { value: host.name }).then((name) => (name === null ? undefined : save(name)));
}
