import { isHiddenRunChat, isHiddenTaskChat } from "@milagre/shared/chats";
import type { CoordinatorState, LinkState, LinkedWork } from "../model";
import type { RunStatuses } from "./agent-runs.ts";

export type ChatLayout = "single" | "grid" | "split";

const LAYOUT_KEY = "milagre.chatLayout";

export function readChatLayout(storage: Pick<Storage, "getItem">): ChatLayout {
  const value = storage.getItem(LAYOUT_KEY);
  return value === "grid" || value === "split" ? value : "single";
}

export function saveChatLayout(storage: Pick<Storage, "setItem">, layout: ChatLayout) {
  storage.setItem(LAYOUT_KEY, layout);
}

export function activeChatKeys(runs: RunStatuses, work: LinkedWork, states: Record<string, CoordinatorState | LinkState>): string[] {
  const keys = new Set([...Object.keys(runs), ...work.delegations.flatMap((item) => (item.to_chat ? [item.to_chat] : []))]);
  const sessions = new Map<string, CoordinatorState["sessions"][string] | LinkState["sessions"][string]>();
  for (const [path, state] of Object.entries(states))
    for (const session of Object.values(state.sessions ?? {})) {
      const key = `${path}#${session.id}`;
      sessions.set(key, session);
      if (session.unread && !session.archived) keys.add(key);
    }
  const waiting = (key: string) => Boolean(runs[key]?.approvals.length || runs[key]?.questions.length);
  return [...keys].filter(
    (key) => !key.startsWith("milagre-link:") && !isHiddenRunChat(sessions.get(key), waiting(key)) && !isHiddenTaskChat(sessions.get(key)),
  );
}

/**
 * The minimized tiles still in the grid. A Chat that leaves the grid forgets it was minimized, so its next run shows its
 * tile again, and the focused Chat is never minimized: focusing one, from its chip or the sidebar, brings its tile back.
 * Returns `minimized` itself when nothing changed.
 */
export function keptMinimized(minimized: readonly string[], tiles: readonly string[], focused: string | null): readonly string[] {
  const next = minimized.filter((key) => key !== focused && tiles.includes(key));
  return next.length === minimized.length ? minimized : next;
}

export const draftTileKey = (projectPath: string) => `${projectPath}#0`;
export const isDraftTileKey = (key: string) => key.endsWith("#0");

export function gridChats(previous: readonly string[], active: readonly string[], focused: string | null): readonly string[] {
  const wanted = new Set(active);
  if (focused) wanted.add(focused);
  const draft = previous.findIndex((key) => isDraftTileKey(key) && !wanted.has(key));
  const kept = previous.flatMap((key, index) => (wanted.has(key) ? [key] : index === draft && focused && !previous.includes(focused) ? [focused] : []));
  const next = [...kept, ...[...wanted].filter((key) => !kept.includes(key))];
  return next.length === previous.length && next.every((key, index) => key === previous[index]) ? previous : next;
}
