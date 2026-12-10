import { useSyncExternalStore } from "react";

const wanted = new Map<string, string>();
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => listeners.delete(notify);
};

/** Asks the Chat `chatId` to open its design panel on `designId` the next time it shows, as opening a design card does. */
export function requestDesignOpen(chatId: string, designId: string) {
  wanted.set(chatId, designId);
  listeners.forEach((notify) => notify());
}

/** The design someone asked this Chat to open and it hasn't opened yet. */
export function useWantedDesign(chatId: string | null): string | null {
  return useSyncExternalStore(subscribe, () => (chatId ? (wanted.get(chatId) ?? null) : null));
}

export function designOpened(chatId: string) {
  if (wanted.delete(chatId)) listeners.forEach((notify) => notify());
}
