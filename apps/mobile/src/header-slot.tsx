import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { sharedValue } from "./shared-value.ts";

/**
 * A pane's native header content, kept apart from its screen options. expo-router publishes a Stack.Screen's options and a
 * Stack.Toolbar's children to the navigator whenever they change, which re-renders the navigator; what changes with every
 * Chat render goes through this slot instead, and the options stay the same object.
 */
const headerSlotStore = (content: ReactNode) => sharedValue(content);
export type HeaderSlotStore = ReturnType<typeof headerSlotStore>;
export function HeaderSlot({ slot }: { slot: HeaderSlotStore }) {
  return <>{useSyncExternalStore(slot.subscribe, slot.get)}</>;
}
export function useHeaderSlot(content: ReactNode) {
  const [slot] = useState(() => headerSlotStore(content));
  useLayoutEffect(() => slot.set(content), [slot, content]);
  return slot;
}
