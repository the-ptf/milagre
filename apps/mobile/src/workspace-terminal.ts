import { sessionIdFromKey } from "@milagre/shared/agent-runs";
import type { TerminalInfo, TerminalList } from "@milagre/shared/terminal";
import { useCallback, useState, useSyncExternalStore } from "react";
import { Alert } from "react-native";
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
type Selection = { id?: string; error?: string };
const opening = new Map<string, { cwd?: string; request: Promise<TerminalInfo | null> }>();
const selectedTerminals = new Map<string, Selection>();

function publish(key: string, value: Selection) {
  selectedTerminals.set(key, value);
  listeners.forEach((listener) => listener());
}

export function useSelectedTerminal(key: string) {
  const selected = useSyncExternalStore(subscribe, () => selectedTerminals.get(key));
  const select = useCallback((id: string | null) => publish(key, { id: id ?? undefined }), [key]);
  const clearError = useCallback(() => {
    if (selected?.error && selectedTerminals.get(key) === selected) publish(key, { id: selected.id });
  }, [key, selected]);
  const active = selected?.id;
  const onList = useCallback(
    (terminals: TerminalInfo[]) => {
      if (active && selectedTerminals.get(key)?.id === active && !opening.has(key) && !terminals.some((terminal) => terminal.id === active)) {
        select(null);
      }
    },
    [key, active, select],
  );
  const open = useOpenTerminal(key);
  return { active, error: selected?.error, select, open, onList, clearError };
}

function useOpenTerminal(key: string) {
  return useCallback(
    (client: Client, chatId: string, cwd?: string, command?: string, initial = false, onFailure?: (message: string) => void) => {
      const pending = opening.get(key);
      if (initial && pending && pending.cwd === cwd) return pending.request;
      const selection = { id: selectedTerminals.get(key)?.id };
      publish(key, selection);
      const request = client
        .call<TerminalInfo>("terminal:open", [{ chatId, ...(cwd ? { cwd } : {}), ...(command ? { command } : {}) }])
        .then((terminal) => {
          if (selectedTerminals.get(key) === selection) publish(key, { id: terminal.id });
          return terminal;
        })
        .catch((failure) => {
          if (selectedTerminals.get(key) === selection) {
            const error = failure instanceof Error ? failure.message : "Couldn't open a Terminal.";
            if (onFailure) onFailure(error);
            else publish(key, { ...selection, error });
          }
          return null;
        })
        .finally(() => {
          if (opening.get(key)?.request === request) opening.delete(key);
        });
      opening.set(key, { cwd, request });
      return request;
    },
    [key],
  );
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
function beginLaunch(where: Where, drawer: Drawer) {
  const key = phoneWorkspace(where);
  const ownerKey = `${where.hostId}|${where.projectPath}#${drawer.owner}`;
  const selection = selectedTerminals.get(ownerKey);
  const launch = Symbol();
  launches.set(drawer, launch);
  return () => drawers.get(key) === drawer && launches.get(drawer) === launch && selectedTerminals.get(ownerKey) === selection;
}

export async function showWorkspaceTerminal(where: Where, project: OpenProject | undefined, chatId: number, client: Client | null) {
  const key = phoneWorkspace(where);
  const drawer = drawers.get(key);
  let owner = liveOwner(where, project, drawer, chatId)?.id ?? chatId;
  if (drawer && owner !== chatId && client?.url === where.hostId) {
    const current = beginLaunch(where, drawer);
    const list = (id: number) => client.call<TerminalList>("terminal:list", [{ chatId: `${where.projectPath}#${id}` }]);
    try {
      const selected = await list(chatId);
      if (!current()) return;
      if (selected.terminals.length || !(await list(owner)).terminals.length) owner = chatId;
      if (!current()) return;
    } catch {
      if (!current()) return;
      Alert.alert("Couldn't list Terminals", "Check the connection to your computer and try again.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Try again",
          onPress: () => {
            if (current()) void showWorkspaceTerminal(where, project, chatId, client);
          },
        },
      ]);
      return;
    }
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
  const foreground = selected === undefined ? undefined : project?.state.sessions[selected];
  const chat = shared ?? foreground;
  const savedChatId = foreground && !foreground.archived && foreground.id > 0 ? chatId : null;
  const open = useOpenTerminal(`${where?.hostId}|${chatId}`);
  const newTerminal =
    where && key && drawer && savedChatId && foreground && terminalChatId !== savedChatId && client?.url === where.hostId
      ? {
          chat: foreground,
          async open(cwd?: string) {
            if (!drawer.open || drawers.get(key) !== drawer) return;
            const current = beginLaunch(where, drawer);
            const terminal = await open(client, savedChatId, cwd, undefined, false, (message) => {
              if (current()) Alert.alert("Couldn't open a Terminal", message);
            });
            if (terminal && current()) update(key, { owner: foreground.id, open: true });
          },
        }
      : undefined;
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
    creation: { selectedChatId: savedChatId && (terminalChatId === savedChatId || newTerminal) ? savedChatId : null, newTerminal },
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
