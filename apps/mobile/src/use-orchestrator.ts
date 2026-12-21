import { useCallback, useEffect } from "react";
import { randomUUID } from "expo-crypto";
import { useFocusEffect } from "expo-router";
import { createOrchestratorStore, EMPTY_ORCHESTRATOR, type OrchestratorClient, type OrchestratorState, type OrchestratorStore } from "./orchestrator-store";
import { appForeground } from "./app-activity.ts";
import { useStoreState } from "./shared-value.ts";

const stores = new WeakMap<object, OrchestratorStore>();
const lastRead = new Map<string, OrchestratorStore>();
const urlOf = (client: OrchestratorClient) => ("url" in client && typeof client.url === "string" ? client.url : null);
function orchestratorStore(client: OrchestratorClient): OrchestratorStore {
  let store = stores.get(client);
  if (!store) {
    const url = urlOf(client);
    const previous = url && lastRead.get(url)?.get().snapshot;
    store = createOrchestratorStore(client, appForeground, previous ? { ...previous, canResolveSuggestions: false } : null, randomUUID);
    stores.set(client, store);
    if (url) lastRead.set(url, store);
  }
  return store;
}

const IDLE: OrchestratorState = { ...EMPTY_ORCHESTRATOR, loading: false };

/** What the client's Orchestrator last read, without reading it again. */
export function useOrchestratorState(client: OrchestratorClient | null): OrchestratorState {
  const store = client ? orchestratorStore(client) : null;
  return useStoreState(store, IDLE);
}

/** The connected computer's Orchestrator: its settings, tasks and memory, read again on each "orchestrator" signal. */
export function useOrchestrator(client: OrchestratorClient | null) {
  const store = client ? orchestratorStore(client) : null;
  const state = useStoreState(store, IDLE);
  useEffect(() => store?.acquire(), [store]);
  useFocusEffect(
    useCallback(() => {
      void store?.refresh();
    }, [store]),
  );
  return { ...state, store };
}

/** The effort the Orchestrator started a Chat with; only reads the Orchestrator for a Chat it started. */
export function useTaskEffort(client: OrchestratorClient | null, taskId: string | undefined): string | null {
  const { snapshot } = useOrchestrator(taskId ? client : null);
  return snapshot?.tasks.find((task) => task.id === taskId || task.remoteTaskId === taskId)?.effort ?? null;
}
