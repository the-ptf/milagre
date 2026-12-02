import { createContext } from "react";
import { router } from "expo-router";
import { terminalPlaces } from "./terminal";

export const TerminalRunContext = createContext<((command: string) => void) | null>(null);

const pending = new Map<string, string[]>();
const listeners = new Set<(chatId: string) => void>();

export function queueTerminalRun(chatId: string, command: string) {
  pending.set(chatId, [...(pending.get(chatId) ?? []), command]);
  for (const listener of listeners) listener(chatId);
}

export function takeTerminalRuns(chatId: string): string[] {
  const commands = pending.get(chatId) ?? [];
  pending.delete(chatId);
  return commands;
}

export function onTerminalRun(listener: (chatId: string) => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function terminalRunner(target: {
  chatId: string;
  chat: { archived?: boolean } | null | undefined;
  offline: boolean;
  docked: boolean;
  dock: (chatId: string) => void;
  hostId: string;
}) {
  const { chatId, chat } = target;
  if (!chat || chat.archived || target.offline) return undefined;
  return (command: string) => {
    queueTerminalRun(chatId, command);
    if (target.docked) return target.dock(chatId);
    const places = terminalPlaces(chat);
    router.push({ pathname: "/terminal-sheet", params: { hostId: target.hostId, chatId, ...(places?.length ? { places: JSON.stringify(places) } : {}) } });
  };
}
