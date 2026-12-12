import { createContext, useEffect, useMemo } from "react";
import { AppState } from "react-native";
import type { HostUpdate } from "@milagre/shared/app-update";
import type { ComputerUpdates, UpdateTarget } from "@milagre/shared/computer-updates";
import type { ProviderUpdate } from "@milagre/shared/model";
import { useComputerUpdates } from "@milagre/shared/use-computer-updates";
import { createClient, type Client } from "./client";
import { savedUpdateSnoozes } from "./hosts-native";
import { relayRuntime } from "./relay-native";
import type { useSession } from "./session";

export const PhoneUpdates = createContext<ComputerUpdates>(null!);

function target(client: Client, name: string, refresh: () => void): UpdateTarget {
  return {
    id: client.url,
    name,
    connection: client,
    app: () => client.call<HostUpdate>("app-update:state"),
    providers: () => client.call<ProviderUpdate[]>("agent:provider-updates"),
    check: () => client.call<HostUpdate>("app-update:check"),
    restart: () => client.call("app-update:install"),
    install: async (provider, version) => {
      const result = await client.call<{ ok: boolean; error?: string }>("agent:update-cli", [provider, version]);
      if (result.ok) refresh();
      return result;
    },
  };
}
export function usePhoneUpdates({ hosts, client, hostName, refreshProviders }: ReturnType<typeof useSession>) {
  const targets = useMemo(() => {
    const list = hosts.filter((host) => host.id !== client?.url).map((host) => target(createClient(host, fetch, 10000, relayRuntime), host.name, () => {}));
    if (client) list.unshift(target(client, hostName || "Computer", () => void refreshProviders()));
    return list;
  }, [hosts, client, hostName, refreshProviders]);
  const store = useComputerUpdates(targets, savedUpdateSnoozes);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void store.refreshAll();
    });
    return () => subscription.remove();
  }, [store]);
  return store;
}
