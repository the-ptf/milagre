import { useSyncExternalStore } from "react";
import { parseDevicePins, setPin, type DevicePins } from "@milagre/shared/chat-pins";
import type { AgentSession } from "@milagre/shared/model";
import { preferenceStorage as localStorage } from "./preference-storage.ts";
import type { ChatOrdering, FreeOrder } from "./chat-list.ts";
import { useSettings } from "./settings.ts";

/** A store of one of this device's preferences, kept as JSON under `key` and read again when another window changes it. */
function deviceStore<T>(key: string, parse: (raw: unknown) => T, empty: T) {
  const load = (): T => {
    try {
      return parse(JSON.parse(localStorage.getItem(key) ?? "{}"));
    } catch {
      return empty;
    }
  };
  let current: T | undefined;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const get = () => (current ??= load());
  const set = (next: T) => {
    current = next;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
    listeners.forEach((listener) => listener());
  };
  window.addEventListener("storage", (event) => {
    if (event.key !== key) return;
    current = load();
    listeners.forEach((listener) => listener());
  });
  return { subscribe, get, set };
}

const pins = deviceStore("milagre.chatPins", parseDevicePins, {});

export function parseFreeOrder(raw: unknown): FreeOrder {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const kept: Record<string, number> = {};
  for (const [key, rank] of Object.entries(raw)) if (/#\d+$/.test(key) && typeof rank === "number" && Number.isFinite(rank)) kept[key] = rank;
  return kept;
}

const freeOrder = deviceStore("milagre.chatFreeOrder", parseFreeOrder, {});

export function useChatPins(): DevicePins {
  return useSyncExternalStore(pins.subscribe, pins.get);
}

/** This device's pins and the Chat order to list by: Free order carries the ranks the user dragged Chats to. */
export function useChatPlacement(): { pins: DevicePins; order: ChatOrdering } {
  const { chatOrder } = useSettings();
  const ranks = useSyncExternalStore(freeOrder.subscribe, freeOrder.get);
  return { pins: useChatPins(), order: chatOrder === "free" ? ranks : chatOrder };
}

type Sessions = Iterable<Pick<AgentSession, "id" | "pinned" | "pin_order">>;

export function pinChat(scope: string, sessions: Sessions, id: number, order: number | null) {
  pins.set(setPin(pins.get(), scope, sessions, id, order));
}

export const getFreeOrder = freeOrder.get;

/** Saves the ranks a drop in Free order gave (`freeDrop`), on this device only. */
export function placeChats(ranks: Readonly<Record<string, number>>) {
  if (Object.keys(ranks).length) freeOrder.set({ ...freeOrder.get(), ...ranks });
}
