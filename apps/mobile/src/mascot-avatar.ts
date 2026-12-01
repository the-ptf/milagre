import { useSyncExternalStore } from "react";
import { ORCHESTRATOR_DEFAULTS } from "@milagre/shared/orchestrator";

let picked = ORCHESTRATOR_DEFAULTS.mascotAvatar;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const read = () => picked;

/** Shows the home Orchestrator's mascot shape everywhere a Mascot draws without an `avatar` of its own. */
export function showMascotAvatar(id: string) {
  if (id === picked) return;
  picked = id;
  listeners.forEach((listener) => listener());
}

/** The home Orchestrator's mascot shape, an id from MASCOT_AVATARS. */
export function useMascotAvatar(): string {
  return useSyncExternalStore(subscribe, read);
}
