import { useSyncExternalStore } from "react";

let pending = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Asks the iPad's Orchestrator page to show what waits for the user in the card beside its board. */
export function askWaitingPane() {
  pending = true;
  emit();
}

/** Whether the sidebar's Orchestrator row asked for the waiting tasks and no page has shown them yet. */
export function useWaitingPaneAsked() {
  return useSyncExternalStore(subscribe, () => pending);
}

export function clearWaitingPaneAsk() {
  if (!pending) return;
  pending = false;
  emit();
}
