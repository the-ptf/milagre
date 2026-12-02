import { createContext } from "react";
import { router } from "expo-router";
import { terminalPlaces } from "./terminal";

export const TerminalRunContext = createContext<((command: string) => void) | null>(null);

type RunTarget = { hostId: string; chatId: string };

const pending = new Map<string, string[]>();
const listeners = new Set<(target: RunTarget) => void>();

const runKey = ({ hostId, chatId }: RunTarget) => JSON.stringify([hostId, chatId]);

function queueTerminalRun(target: RunTarget, command: string) {
  const key = runKey(target);
  pending.set(key, [...(pending.get(key) ?? []), command]);
  for (const listener of listeners) listener(target);
}

export function takeTerminalRuns(target: RunTarget): string[] {
  const key = runKey(target);
  const commands = pending.get(key) ?? [];
  pending.delete(key);
  return commands;
}

export function onTerminalRun(target: RunTarget, listener: () => void) {
  const forTarget = (run: RunTarget) => {
    if (run.hostId === target.hostId && run.chatId === target.chatId) listener();
  };
  listeners.add(forTarget);
  return () => void listeners.delete(forTarget);
}

export function terminalRunner(target: {
  chatId: string;
  chat: { archived?: boolean } | null | undefined;
  offline: boolean;
  docked: boolean;
  dock: (chatId: string) => void;
  hostId: string;
}) {
  const { chatId, chat, hostId } = target;
  if (!chat || chat.archived || target.offline) return undefined;
  return (command: string) => {
    queueTerminalRun({ hostId, chatId }, command);
    if (target.docked) return target.dock(chatId);
    const places = terminalPlaces(chat);
    router.push({ pathname: "/terminal-sheet", params: { hostId, chatId, ...(places?.length ? { places: JSON.stringify(places) } : {}) } });
  };
}
