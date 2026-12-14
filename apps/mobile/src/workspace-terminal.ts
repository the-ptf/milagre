import { sessionIdFromKey } from "@milagre/shared/agent-runs";
import type { TerminalList } from "@milagre/shared/terminal";
import { useCallback, useState, useSyncExternalStore } from "react";
import type { Client, OpenProject } from "./client";
import { inScope, phoneWorkspace } from "./workspace-tabs-kinds";
import type { Where } from "./workspace-tabs-panel";

type Drawer = { owner: number; open: boolean };
const drawers = new Map<string, Drawer>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const selectedTerminals = new Map<string, { id?: string }>();
export function useSelectedTerminal(key: string) {
  const active = useSyncExternalStore(subscribe, () => selectedTerminals.get(key)?.id);
  const select = useCallback(
    (id: string | null) => {
      if (id) selectedTerminals.set(key, { id });
      else selectedTerminals.delete(key);
      listeners.forEach((listener) => listener());
    },
    [key],
  );
  const beginOpen = useCallback(() => {
    const pending = { id: selectedTerminals.get(key)?.id };
    selectedTerminals.set(key, pending);
    return (id: string) => {
      if (selectedTerminals.get(key) === pending) select(id);
    };
  }, [key, select]);
  return [active, select, beginOpen] as const;
}

function update(key: string, value: Drawer) {
  drawers.set(key, value);
  listeners.forEach((listener) => listener());
}

function liveOwner(where: Where, project: OpenProject | undefined, drawer: Drawer | undefined, selected: number | undefined) {
  const owner = drawer && project?.state.sessions[drawer.owner];
  if (!owner || owner.archived || (owner.done_at && owner.id !== selected)) return undefined;
  return inScope(owner, where.worktreeId) ? owner : undefined;
}

const launches = new WeakMap<Drawer, symbol>();
export async function showWorkspaceTerminal(where: Where, project: OpenProject | undefined, chatId: number, client: Client | null) {
  const key = phoneWorkspace(where);
  const drawer = drawers.get(key);
  let owner = liveOwner(where, project, drawer, chatId)?.id ?? chatId;
  if (drawer && owner !== chatId && client?.url === where.hostId) {
    const launch = Symbol();
    launches.set(drawer, launch);
    const list = await client.call<TerminalList>("terminal:list", [{ chatId: `${where.projectPath}#${chatId}` }]).catch(() => null);
    if (drawers.get(key) !== drawer || launches.get(drawer) !== launch) return;
    if (list?.terminals.length) owner = chatId;
  }
  update(key, { owner, open: true });
}

export function useChatTerminal(
  where: Where | null,
  project: OpenProject | undefined,
  chatId: string | undefined,
  wide: boolean,
  client: Client | null = null,
) {
  const [local, setLocal] = useState<string>();
  const [mounted, setMounted] = useState<string>();
  const key = where && phoneWorkspace(where);
  const drawer = useSyncExternalStore(subscribe, () => (key ? drawers.get(key) : undefined));
  const selected = chatId ? sessionIdFromKey(chatId) : undefined;
  const shared = where && liveOwner(where, project, drawer, selected);
  const terminalChatId = shared && project ? `${project.path}#${shared.id}` : chatId;
  const terminalDocks = !!where || wide;
  const chat = shared ?? (selected === undefined ? undefined : project?.state.sessions[selected]);
  const terminalShown = where ? !!shared && !!drawer?.open : wide && !!chat && !chat.archived && local === chatId;
  if (terminalShown && mounted !== terminalChatId) setMounted(terminalChatId);
  const dock = (target: string) => {
    if (key) update(key, { owner: sessionIdFromKey(target), open: true });
    else setLocal(target);
  };
  const hideTerminal = () => {
    if (!key) setLocal(undefined);
    else if (drawer && drawers.get(key) === drawer) update(key, { ...drawer, open: false });
  };
  return {
    run: { chatId: chatId ?? "", docked: terminalDocks, dock },
    terminalChatId,
    terminalDocks,
    terminalShown,
    showTerminal: () => {
      if (where && selected !== undefined) return showWorkspaceTerminal(where, project, selected, client);
      if (terminalChatId) dock(terminalChatId);
    },
    hideTerminal,
    mounted: mounted === terminalChatId,
    onClosed: () => setMounted(undefined),
    chat,
  };
}
