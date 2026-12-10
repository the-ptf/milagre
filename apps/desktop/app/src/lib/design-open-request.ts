import { useSyncExternalStore } from "react";

export type WantedDesign = { id: string; version: number };

const wanted = new Map<string, WantedDesign>();
const listeners = new Set<() => void>();
const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => listeners.delete(notify);
};

/** Asks the Chat `chatId` to open its design panel on that design's version the next time it shows, as opening a design card does. */
export function requestDesignOpen(chatId: string, design: WantedDesign) {
  wanted.set(chatId, { id: design.id, version: design.version });
  listeners.forEach((notify) => notify());
}

/** The design someone asked this Chat to open and it hasn't opened yet. */
export function useWantedDesign(chatId: string | null): WantedDesign | null {
  return useSyncExternalStore(subscribe, () => (chatId ? (wanted.get(chatId) ?? null) : null));
}

export function designOpened(chatId: string) {
  if (wanted.delete(chatId)) listeners.forEach((notify) => notify());
}
