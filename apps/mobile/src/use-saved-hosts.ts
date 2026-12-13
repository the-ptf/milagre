import { useCallback, useEffect, useEffectEvent, useState } from "react";
import type { Client } from "./client";
import type { SavedHost } from "./hosts-store";
import type { ChatLocation } from "./navigation-store";
import { savedHosts, savedNavigation } from "./hosts-native";
import { FLEET_CHANNEL_TOKEN } from "@milagre/shared/fleet";
import { lanRoutes } from "./routes-native";
import { pauseFleetTransports } from "./relay-native";
import { useFleetSetting } from "./fleet-setting";
import { fleetStatus, useRefreshFleet } from "./fleet-native";
import type { FleetMembership } from "./fleet-choices";

export function useFleetDisconnect(client: Client | null, disconnect: () => void) {
  const [enabled] = useFleetSetting();
  const leave = useEffectEvent(disconnect);
  useEffect(() => {
    if (enabled) return;
    pauseFleetTransports();
    if (client?.fleet) {
      client.retire();
      leave();
    }
  }, [enabled, client]);
}

export function useSavedHosts() {
  const [hosts, setHosts] = useState<SavedHost[]>([]);
  const [fleet, setFleet] = useState<FleetMembership>("none");
  const [booted, setBooted] = useState(false);
  const [lastLocation, setLastLocation] = useState<ChatLocation | null>(null);
  const loadHosts = useCallback(async () => {
    const membership = fleetStatus().catch((): FleetMembership => "none");
    try {
      const list = await savedHosts.list();
      setHosts(list);
      for (const saved of list) if (saved.routes || saved.token !== FLEET_CHANNEL_TOKEN) lanRoutes.set(saved.id, saved.token, saved.routes?.lan);
      return list;
    } finally {
      setFleet(await membership);
    }
  }, []);
  useRefreshFleet(loadHosts);
  // Saved computers are read once at launch; the startup splash waits for them.
  useEffect(() => {
    void Promise.all([
      Promise.resolve()
        .then(loadHosts)
        .catch(() => {}),
      savedNavigation.read().then(setLastLocation),
    ]).finally(() => setBooted(true));
  }, [loadHosts]);
  return { hosts, fleet, booted, lastLocation, setLastLocation, loadHosts };
}
