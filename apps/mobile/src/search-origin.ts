import { useSyncExternalStore } from "react";

export type SearchOrigin = "chats" | "routines" | "pull-requests" | "settings";

let origin: SearchOrigin = "chats";
const listeners = new Set<() => void>();

/** Records the tab the user was on, so Search lists what belongs to it first. */
export function setSearchOrigin(next: SearchOrigin) {
  if (next === origin) return;
  origin = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The last tab open before Search. */
export function useSearchOrigin() {
  return useSyncExternalStore(subscribe, () => origin);
}
