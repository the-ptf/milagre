import { useCallback, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { CONTEXT_DEFAULTS, type ContextSettings } from "@milagre/shared/context-settings";
import { rpcDataKey } from "./use-rpc";
import type { Client } from "./client";
import { onAppState } from "./app-activity.ts";
import { useSession } from "./session";
import { listenerSet, perClient, useStoreState } from "./shared-value.ts";

type SettingsSnapshot = { settings: ContextSettings; ready: boolean; error: string };
const EMPTY: SettingsSnapshot = { settings: CONTEXT_DEFAULTS, ready: false, error: "" };

export function createContextSettingsStore(client: Pick<Client, "call">) {
  let snapshot = EMPTY;
  let dataKey = "";
  let reading: Promise<void> | null = null;
  let generation = 0;
  const listeners = listenerSet();
  let unwatch = () => {};
  function publish(next: SettingsSnapshot) {
    if (snapshot.settings === next.settings && snapshot.ready === next.ready && snapshot.error === next.error) return;
    snapshot = next;
    listeners.notify();
  }
  function refresh(afterSave = false): Promise<void> {
    if (afterSave) {
      generation++;
      reading = null;
    }
    if (reading) return reading;
    const started = generation;
    const read = (async () => {
      await Promise.resolve();
      try {
        const settings = await client.call<ContextSettings | null | undefined>("context:settings:read", []);
        if (started !== generation) return;
        if (!settings) return publish(EMPTY);
        const nextKey = rpcDataKey(settings);
        publish({ settings: nextKey === dataKey ? snapshot.settings : settings, ready: true, error: "" });
        dataKey = nextKey;
      } catch (error) {
        if (started === generation) publish({ ...snapshot, error: error instanceof Error ? error.message : String(error) });
      } finally {
        if (started === generation) reading = null;
      }
    })();
    reading = read;
    return read;
  }
  return {
    get: () => snapshot,
    refresh: () => refresh(),
    subscribe(listener: () => void) {
      const unsubscribe = listeners.subscribe(listener);
      if (listeners.count() === 1) {
        let state = AppState.currentState;
        unwatch = onAppState((next) => {
          const returned = next === "active" && state !== "active";
          state = next;
          if (returned) void refresh();
        });
        void refresh();
      }
      return () => {
        unsubscribe();
        if (!listeners.count()) unwatch();
      };
    },
    async save(patch: Partial<ContextSettings>) {
      await client.call("context:settings:save", [patch]);
      await refresh(true);
    },
  };
}

export const contextSettingsStore = perClient((client: Client) => createContextSettingsStore(client));

export function useContextSettings() {
  const { client } = useSession();
  const store = client ? contextSettingsStore(client) : null;
  const query = useStoreState(store, EMPTY);
  useFocusEffect(
    useCallback(() => {
      void store?.refresh();
    }, [store]),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  return {
    settings: query.settings,
    ready: query.ready,
    saving,
    error: error || query.error,
    save: async (patch: Partial<ContextSettings>) => {
      if (!store) return;
      setSaving(true);
      setError("");
      try {
        await store.save(patch);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not save context settings.");
      } finally {
        setSaving(false);
      }
    },
  };
}
