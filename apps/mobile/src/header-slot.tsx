import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";

/**
 * A pane's native header content, kept apart from its screen options. expo-router publishes a Stack.Screen's options and a
 * Stack.Toolbar's children to the navigator whenever they change, which re-renders the navigator; what changes with every
 * Chat render goes through this slot instead, and the options stay the same object.
 */
export type HeaderSlotStore = { get: () => ReactNode; set: (content: ReactNode) => void; subscribe: (listener: () => void) => () => void };
function headerSlotStore(initial: ReactNode): HeaderSlotStore {
  let content = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => content,
    set(next) {
      if (next === content) return;
      content = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
export function HeaderSlot({ slot }: { slot: HeaderSlotStore }) {
  return <>{useSyncExternalStore(slot.subscribe, slot.get)}</>;
}
export function useHeaderSlot(content: ReactNode) {
  const [slot] = useState(() => headerSlotStore(content));
  useLayoutEffect(() => slot.set(content), [slot, content]);
  return slot;
}
