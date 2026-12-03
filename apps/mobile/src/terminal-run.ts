import { createContext, useEffect, useRef } from "react";
import { router } from "expo-router";
import { touchPane } from "./beside-session";
import { terminalPlaces } from "./terminal";

export const TerminalRunContext = createContext<((command: string) => void) | null>(null);

type RunTarget = { hostId: string; chatId: string };
export type TerminalRun = RunTarget & { command: string };

const pending = new Map<string, string[]>();
const listeners = new Set<(target: RunTarget) => void>();
let sheetRun: { id: string; run: TerminalRun } | null = null;

const runKey = ({ hostId, chatId }: RunTarget) => JSON.stringify([hostId, chatId]);

function queueTerminalRun(target: RunTarget, command: string) {
  const key = runKey(target);
  pending.set(key, [...(pending.get(key) ?? []), command]);
  for (const listener of listeners) listener(target);
}

function takeTerminalRuns(target: RunTarget): string[] {
  const key = runKey(target);
  const commands = pending.get(key) ?? [];
  pending.delete(key);
  return commands;
}

function onTerminalRun(target: RunTarget, listener: () => void) {
  const forTarget = (run: RunTarget) => {
    if (run.hostId === target.hostId && run.chatId === target.chatId) listener();
  };
  listeners.add(forTarget);
  return () => void listeners.delete(forTarget);
}

export function takeSheetRun(id: string | undefined): TerminalRun | undefined {
  if (!id || sheetRun?.id !== id) return undefined;
  const { run } = sheetRun;
  sheetRun = null;
  return run;
}

export function useTerminalRuns(hostId: string | undefined, chatId: string | undefined, first: TerminalRun | undefined, run: (command: string) => void) {
  const pendingFirst = useRef(first);
  useEffect(() => {
    if (!hostId || !chatId) return;
    const target = { hostId, chatId };
    const drain = () => {
      const own = pendingFirst.current?.hostId === hostId && pendingFirst.current.chatId === chatId ? [pendingFirst.current.command] : [];
      pendingFirst.current = undefined;
      for (const command of [...own, ...takeTerminalRuns(target)]) run(command);
    };
    drain();
    return onTerminalRun(target, drain);
  }, [hostId, chatId, run]);
}

export function terminalRunner(target: {
  chatId: string;
  chat: { archived?: boolean } | null | undefined;
  offline: boolean;
  docked: boolean;
  dock: (chatId: string) => void;
  hostId: string;
  secondary: boolean;
}) {
  const { chatId, chat, hostId } = target;
  if (!chat || chat.archived || target.offline) return undefined;
  return (command: string) => {
    if (target.docked) {
      queueTerminalRun({ hostId, chatId }, command);
      return target.dock(chatId);
    }
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    sheetRun = { id, run: { hostId, chatId, command } };
    const places = terminalPlaces(chat);
    touchPane(target.secondary ? "beside" : "routed");
    router.push({ pathname: "/terminal-sheet", params: { hostId, chatId, run: id, ...(places?.length ? { places: JSON.stringify(places) } : {}) } });
  };
}
