import { preferenceStorage as localStorage } from "./preference-storage.ts";
import { useSyncExternalStore } from "react";
import type { TerminalInfo } from "@milagre/shared/terminal";
import { chatKey, projectOfKey, sessionIdFromKey } from "./agent-runs";
import { useSettings } from "./settings";
import { tabWorktree } from "@milagre/shared/workspace-tabs";

const TERMINAL_HEIGHT_KEY = "milagre.terminal.height";
export const TERMINAL_HEIGHT = { initial: 280, min: 120 };

type ChatTerminals = { terminals: TerminalInfo[]; active: string | null; open: boolean; picking: boolean };
type State = { chats: Record<string, ChatTerminals>; height: number };

const EMPTY: ChatTerminals = { terminals: [], active: null, open: false, picking: false };

function savedHeight(): number {
  const value = Number(localStorage?.getItem(TERMINAL_HEIGHT_KEY));
  return Number.isFinite(value) && value >= TERMINAL_HEIGHT.min ? value : TERMINAL_HEIGHT.initial;
}

let state: State = { chats: {}, height: savedHeight() };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
function set(next: State) {
  state = next;
  listeners.forEach((listener) => listener());
}
let recent: string[] = [];
function patchChat(chatId: string, patch: Partial<ChatTerminals>) {
  const current = state.chats[chatId] ?? EMPTY;
  const next = { ...current, ...patch };
  if (patch.open === true || (!next.terminals.length && !next.picking)) {
    recent = recent.filter((key) => key !== chatId);
    if (patch.open) recent.unshift(chatId);
  }
  set({ ...state, chats: { ...state.chats, [chatId]: next } });
}

export function chatTerminals(chatId: string | null): ChatTerminals {
  return (chatId && state.chats[chatId]) || EMPTY;
}

type TerminalOwner = { id: number; archived?: boolean; done_at?: number; worktree_id?: number };

/** Keep the shell with its original Chat while another tab in the same Worktree or Link is in front. */
export function useTerminalOwner<T extends TerminalOwner>(
  project: string | undefined,
  sessions: Record<string, T> | undefined,
  selected: T | undefined,
  place: { id: number; path: string } | "link" | undefined,
  enabled: boolean,
) {
  const { workspaceTabs } = useSettings();
  const terminalOwner = useSyncExternalStore(subscribe, () => {
    if (!enabled || !project || selected?.archived) return undefined;
    const worktree = place === "link" ? place : tabWorktree(project, place);
    if (!workspaceTabs || !sessions || worktree === null) return selected;
    for (const key of recent) {
      if (projectOfKey(key) !== project) continue;
      const owner = sessions[sessionIdFromKey(key)];
      if (!owner || owner.archived || (owner.done_at && owner.id !== selected?.id)) continue;
      if (worktree === "link" || owner.worktree_id === worktree) return owner;
    }
    return selected;
  });
  const terminalChatId = terminalOwner && project ? chatKey(project, terminalOwner.id) : null;
  const newTerminalChatId = terminalChatId && project && selected ? chatKey(project, selected.id) : null;
  return { newTerminalChat: selected ?? terminalOwner, terminalChatId, newTerminalChatId, terminalOpen: useChatTerminals(terminalChatId).open };
}

export function useChatTerminals(chatId: string | null) {
  return useSyncExternalStore(subscribe, () => chatTerminals(chatId));
}

export function useTerminalHeight() {
  return useSyncExternalStore(subscribe, () => state.height);
}

export function setTerminalHeight(height: number) {
  const next = Math.max(TERMINAL_HEIGHT.min, Math.round(height));
  if (next === state.height) return;
  set({ ...state, height: next });
}

export function saveTerminalHeight() {
  localStorage?.setItem(TERMINAL_HEIGHT_KEY, String(state.height));
}

export function applyTerminalList(chatId: string, terminals: TerminalInfo[]) {
  const current = state.chats[chatId] ?? EMPTY;
  const active = terminals.some((terminal) => terminal.id === current.active) ? current.active : (terminals.at(-1)?.id ?? null);
  patchChat(chatId, terminals.length || current.picking ? { terminals, active } : { terminals, active, open: false });
}

export function addTerminal(terminal: TerminalInfo) {
  const current = state.chats[terminal.chatId] ?? EMPTY;
  const terminals = current.terminals.some((item) => item.id === terminal.id) ? current.terminals : [...current.terminals, terminal];
  patchChat(terminal.chatId, { terminals, active: terminal.id, open: true, picking: false });
}

export function updateTerminal(terminal: TerminalInfo) {
  const current = state.chats[terminal.chatId];
  if (!current?.terminals.some((item) => item.id === terminal.id)) return;
  const old = current.terminals.find((item) => item.id === terminal.id)!;
  if (old.title === terminal.title && old.busy === terminal.busy) return;
  patchChat(terminal.chatId, { terminals: current.terminals.map((item) => (item.id === terminal.id ? terminal : item)) });
}

export function removeTerminal(chatId: string, terminalId: string) {
  const current = state.chats[chatId];
  if (!current) return;
  applyTerminalList(
    chatId,
    current.terminals.filter((item) => item.id !== terminalId),
  );
}

export function showTerminal(chatId: string, terminalId: string) {
  patchChat(chatId, { active: terminalId, open: true });
}

export function setTerminalPanelOpen(chatId: string, open: boolean) {
  patchChat(chatId, open ? { open } : { open, picking: false });
}

export function setTerminalPicking(chatId: string, picking: boolean) {
  const current = state.chats[chatId] ?? EMPTY;
  patchChat(chatId, !picking && current.terminals.length ? { picking } : { picking, open: picking });
}
