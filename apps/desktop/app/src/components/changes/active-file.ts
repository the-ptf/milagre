import { useSyncExternalStore } from "react";
import type { Changes } from "./useChanges";

/** The file the reader is on, kept outside React state so scrolling the diff re-renders only what shows it. */
export function visibleFile() {
  let path: string | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => path,
    set: (next: string | null) => {
      if (next === path) return;
      path = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export type ActiveFile = Pick<Changes, "diffOpen" | "scrollTarget" | "visible">;

const nothing = () => () => {};
const none = () => null;

/** The file to mark in the panels: the one in view while the diff is open. */
export function useActivePath(active: ActiveFile | undefined) {
  const visible = useSyncExternalStore(active?.visible.subscribe ?? nothing, active?.visible.get ?? none);
  return active?.diffOpen ? (visible ?? active.scrollTarget?.path) : undefined;
}
