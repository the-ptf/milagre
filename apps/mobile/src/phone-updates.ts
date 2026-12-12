import { createContext, useEffect, useRef } from "react";
import { AppState } from "react-native";
import type { HostUpdate } from "@milagre/shared/app-update";
import type { ComputerUpdates, UpdateTarget } from "@milagre/shared/computer-updates";
import type { ProviderUpdate } from "@milagre/shared/model";
import { useComputerUpdates } from "@milagre/shared/use-computer-updates";
import { credentials } from "./all-computers-store";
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
    restart: (version) => client.call("app-update:install-version", [version]),
    install: async (provider, version) => {
      const result = await client.call<{ ok: boolean; version?: string; error?: string }>("agent:install-offer", [provider, version]);
      if (result.ok) refresh();
      return result;
    },
  };
}
export function usePhoneUpdates({ hosts, client, hostName, refreshProviders }: ReturnType<typeof useSession>) {
  const store = useComputerUpdates(savedUpdateSnoozes);
  const refresh = useRef(refreshProviders);
  const peers = useRef(new Map<string, { key: string; client: Client; close(): void }>());
  useEffect(() => {
    refresh.current = refreshProviders;
  }, [refreshProviders]);
  useEffect(() => {
    const pool = peers.current;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void store.refreshAll();
    });
    return () => {
      subscription.remove();
      for (const peer of pool.values()) peer.close();
      pool.clear();
    };
  }, [store]);
  useEffect(() => {
    const pool = peers.current;
    const others = hosts.filter((host) => host.id !== client?.url);
    for (const [id, peer] of pool) {
      if (others.some((host) => host.id === id && credentials(host) === peer.key)) continue;
      peer.close();
      pool.delete(id);
    }
    const targets = others.map((host) => {
      const cached = pool.get(host.id);
      if (cached) return target(cached.client, host.name, () => {});
      const paired = createClient(host, fetch, 10000, relayRuntime);
      const live = paired.live("", {
        onSignal: (signal) => {
          if (signal === "provider-updates") void store.refreshHost(host.id);
        },
        onStatus: (connected) => {
          if (connected) void store.refreshHost(host.id);
        },
      });
      pool.set(host.id, {
        key: credentials(host),
        client: paired,
        close() {
          live.close();
          paired.retire();
        },
      });
      return target(paired, host.name, () => {});
    });
    if (client) targets.unshift(target(client, hostName || "Computer", () => void refresh.current()));
    store.setTargets(targets);
  }, [store, hosts, client, hostName]);
  return store;
}
