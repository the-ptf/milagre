import { useSyncExternalStore } from "react";

let unreadRuns = false;
const listeners = new Set<() => void>();

export function setUnreadRuns(next: boolean) {
  if (next === unreadRuns) return;
  unreadRuns = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Whether a Routine has a Run nobody has opened yet, for the Routines tab's badge. */
export function useUnreadRuns() {
  return useSyncExternalStore(subscribe, () => unreadRuns);
}
