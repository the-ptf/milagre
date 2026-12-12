import { createContext, useCallback, useEffect, useRef } from "react";
import { randomUUID } from "expo-crypto";
import { AppState } from "react-native";
import type { HostUpdate } from "@milagre/shared/app-update";
import type { ComputerUpdates, InstallOutcome, UpdateTarget } from "@milagre/shared/computer-updates";
import type { ProviderUpdate } from "@milagre/shared/model";
import { useComputerUpdates } from "@milagre/shared/use-computer-updates";
import { retryKind } from "@milagre/shared/send-retry";
import { credentials } from "./all-computers-store";
import { createClient, type Client } from "./client";
import { savedUpdateSnoozes } from "./hosts-native";
import { relayRuntime } from "./relay-native";
import type { useSession } from "./session";

export const PhoneUpdates = createContext<ComputerUpdates>(null!);

function lostUpdateReply(error: unknown) {
  if (retryKind(error) !== "unknown") throw error;
  return { ok: false, delivery: "unknown" } as const;
}

function target(client: Client, name: string, refresh: () => void): UpdateTarget {
  return {
    id: client.url,
    name,
    connection: client,
    app: () => client.call<HostUpdate>("app-update:state"),
    providers: () => client.call<ProviderUpdate[]>("agent:provider-updates"),
    check: () => client.call<HostUpdate>("app-update:check"),
    restart: (version) => client.call("app-update:install-version", [version]).catch(lostUpdateReply),
    createRequestId: randomUUID,
    outcome: (requestId) => client.call<InstallOutcome | null>("agent:install-outcome", [requestId]),
    install: async (provider, version, requestId) => {
      const result = await client
        .call<{ ok: boolean; version?: string; error?: string }>("agent:install-offer", [provider, version, requestId])
        .catch(lostUpdateReply);
      if (result.ok) refresh();
      return result;
    },
  };
}
export function usePhoneUpdates({ hosts, client, hostName, refreshProviders }: ReturnType<typeof useSession>) {
  const store = useComputerUpdates(savedUpdateSnoozes);
  const active = useRef({ client, refreshProviders });
  const targetsRef = useRef<UpdateTarget[]>([]);
  const onStatus = useCallback(
    (source: Client, connected: boolean) => {
      const previous = targetsRef.current.find((item) => item.connection === source);
      if (!previous) return;
      const offline = !connected;
      if (previous.offline !== offline) {
        targetsRef.current = targetsRef.current.map((item) => (item === previous ? { ...item, offline } : item));
        store.setTargets(targetsRef.current);
      }
      if (connected) void store.refreshHost(source.url);
    },
    [store],
  );
  const peers = useRef(new Map<string, { key: string; client: Client; close(): void }>());
  useEffect(() => {
    active.current = { client, refreshProviders };
  }, [client, refreshProviders]);
  useEffect(() => {
    const pool = peers.current;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void store.refreshAll();
    });
    return () => {
      subscription.remove();
      targetsRef.current = [];
      for (const peer of pool.values()) peer.close();
      pool.clear();
    };
  }, [store]);
  useEffect(() => {
    const pool = peers.current;
    const refresh = (id: string) => {
      if (active.current.client?.url === id) void active.current.refreshProviders();
    };
    for (const [id, peer] of pool) {
      if (hosts.some((host) => host.id === id && credentials(host) === peer.key)) continue;
      peer.close();
      pool.delete(id);
    }
    const targets = hosts.map((host) => {
      const cached = pool.get(host.id);
      if (cached) return target(cached.client, host.name, () => refresh(host.id));
      const paired = createClient(host, fetch, 10000, relayRuntime);
      const live = paired.live("", {
        onSignal: (signal) => {
          if (signal === "provider-updates") void store.refreshHost(host.id);
        },
        onStatus: (connected) => onStatus(paired, connected),
      });
      pool.set(host.id, {
        key: credentials(host),
        client: paired,
        close() {
          live.close();
          paired.retire();
        },
      });
      return target(paired, host.name, () => refresh(host.id));
    });
    if (client) {
      const index = targets.findIndex((item) => item.id === client.url);
      const selected = index < 0 ? target(client, hostName || "Computer", () => refresh(client.url)) : targets.splice(index, 1)[0]!;
      targets.unshift(selected);
    }
    const offline = new Set(targetsRef.current.filter((item) => item.offline).map((item) => item.connection));
    targetsRef.current = targets.map((item) => ({ ...item, offline: offline.has(item.connection) }));
    store.setTargets(targetsRef.current);
  }, [store, hosts, client, hostName, onStatus]);
  return { fleet: store, onStatus };
}
