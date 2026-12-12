import { createContext, useEffect, useMemo } from "react";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import type { ComputerUpdates, UpdateTarget } from "@milagre/shared/computer-updates";
import { useComputerUpdates } from "@milagre/shared/use-computer-updates";
import type { UpdateState } from "../../electron";
import { bridgeFor } from "../../lib/computer-bridge";
import { useComputers } from "../../lib/computers";
import { preferenceStorage } from "../../lib/preference-storage";

export const UpdateComputers = createContext<ComputerUpdates | null>(null);
const key = "milagre.computer-update-snoozes";
const storage = {
  load: async () => preferenceStorage.getItem(key),
  save: async (value: string) => preferenceStorage.setItem(key, value),
};

function target(id: string, name: string, onInstalled: () => void): UpdateTarget {
  const bridge = bridgeFor(id);
  const local = id === LOCAL_COMPUTER;
  const current = async () => ({ ...(await bridge.getUpdateState()), current: await bridge.getAppVersion() });
  return {
    id,
    name,
    local,
    connection: bridge,
    holdQuit: local ? bridge.holdUpdateQuit : undefined,
    app: local ? current : bridge.readHostUpdate,
    providers: async () => (await bridge.getProviderUpdates?.()) ?? [],
    restart: local ? bridge.installUpdate : bridge.installHostUpdate,
    check: local ? async () => ({ ...(await bridge.checkForUpdates()), current: await bridge.getAppVersion() }) : bridge.checkHostUpdate,
    outcome: bridge.getInstallOutcome,
    install: async (provider, version, requestId) => {
      const result = await bridge.installProviderOffer(provider, version, requestId);
      if (result.ok && local) onInstalled();
      return result;
    },
  };
}

export function useDesktopUpdates(state: UpdateState | null, installedEvent: string) {
  const { thisMac, computers } = useComputers();
  const local = useMemo(() => target(LOCAL_COMPUTER, thisMac, () => window.dispatchEvent(new Event(installedEvent))), [thisMac, installedEvent]);
  const targets = useMemo(() => {
    const paired = computers
      .filter((c) => c.state !== "off" && c.state !== "refused")
      .map((c) => ({
        ...target(c.id, c.name, () => {}),
        connection: JSON.stringify([c.hostId, c.relayHost, c.addedAt]),
        offline: c.state !== "online",
      }));
    return [local, ...paired];
  }, [local, computers]);
  const store = useComputerUpdates(storage);
  useEffect(() => {
    store.setTargets(targets);
    const unwatch = targets.filter((t) => !t.offline).map((t) => bridgeFor(t.id).onProviderUpdatesChanged?.(() => void store.refresh(t)));
    const focus = () => void store.refreshAll();
    window.addEventListener("focus", focus);
    return () => {
      for (const off of unwatch) off?.();
      window.removeEventListener("focus", focus);
    };
  }, [store, targets]);
  const status = state?.status;
  const version = state?.version;
  useEffect(() => {
    if (status || version) void store.refresh(local);
  }, [store, status, version, local]);
  return store;
}
