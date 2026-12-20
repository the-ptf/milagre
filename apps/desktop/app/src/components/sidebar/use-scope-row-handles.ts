import { useMemo, useRef } from "react";
import type { ArchiveMode, ArchivePlan } from "@milagre/shared/archive";
import { useRoutines } from "../../lib/routines";
import { useEvent } from "../../lib/stable";
import { requestSidebarFocus } from "../composer/use-prompt-focus";
import { frontChat } from "./chat-row-actions";
import { cachedProjectCopy, heartbeatKeys, heartbeatLines, withHeartbeats, type useScopeStates } from "../../lib/sidebar-scopes";
import { bridgeForKey, isRemoteKey } from "../../lib/computer-bridge";
import { pinChat } from "../../lib/chat-pins";
import { keepsOnPin } from "@milagre/shared/chat-pins";
import { patchChatShowingDone } from "../../lib/done-pending";
import { snoozeChat } from "../../lib/snooze-pending";
import type { ChatRowActions, SidebarRecent } from "./ChatRow";
import { openDesignLibrary } from "../../lib/design-library-page";

type ScopeRowHandlesProps = {
  currentKey: string;
  recents: SidebarRecent[];
  onPick?: (id: string, label: string, prompt?: string) => void;
  scopeStates: ReturnType<typeof useScopeStates>["states"];
  scopeChatActions?: (key: string, gitless: boolean) => ChatRowActions;
  onScopeArchiveCheck?: (key: string, id: string, together?: string[]) => Promise<ArchivePlan>;
  onScopeArchive?: (key: string, id: string, mode: ArchiveMode, plan: ArchivePlan, together?: string[]) => void;
  onOpenScopeChat?: (key: string, id: string) => void;
  onHoverChat?: (key: string, id: string) => void;
};

export function useScopeRowHandles({
  currentKey,
  recents,
  onPick,
  scopeStates,
  scopeChatActions,
  onScopeArchiveCheck,
  onScopeArchive,
  onOpenScopeChat,
  onHoverChat,
}: ScopeRowHandlesProps) {
  const { routines } = useRoutines();
  const beatKeys = useMemo(() => heartbeatKeys(routines), [routines]);
  const beats = useMemo(() => heartbeatLines(beatKeys), [beatKeys]);
  const markedRows = useRef(new Map<string, { rows: SidebarRecent[]; keys: string; marked: SidebarRecent[] }>());
  const withBeats = (scopeKey: string, rows: SidebarRecent[]) => {
    const hit = markedRows.current.get(scopeKey);
    if (hit && hit.rows === rows && hit.keys === beatKeys) return hit.marked;
    const marked = withHeartbeats(scopeKey, rows, beats);
    markedRows.current.set(scopeKey, { rows, keys: beatKeys, marked });
    return marked;
  };
  const scopeActions = useRef(new Map<string, ChatRowActions>());
  const scopeSessions = useRef(scopeStates);
  scopeSessions.current = scopeStates;
  const scopeArchive = useRef({ check: onScopeArchiveCheck, archive: onScopeArchive });
  scopeArchive.current = { check: onScopeArchiveCheck, archive: onScopeArchive };
  const actionsFor = (key: string, gitless = false) => {
    const cacheKey = gitless ? `gitless\n${key}` : key;
    let actions = scopeActions.current.get(cacheKey);
    if (!actions) {
      const archivable = !key.startsWith("milagre-link:") && !!onScopeArchiveCheck && !!onScopeArchive;
      actions = {
        ...scopeChatActions?.(key, gitless),
        remote: isRemoteKey(key),
        ...(gitless ? { gitless: true } : {}),
        onPin: (id, order) => {
          const state = scopeSessions.current[key] ?? cachedProjectCopy(key)?.state;
          pinChat(key, Object.values(state?.sessions ?? {}), Number(id), order ?? null);
          if (order != null && keepsOnPin(state?.sessions[Number(id)]))
            void bridgeForKey(key)
              .patchChat(key, Number(id), { kept: true })
              .catch(() => {});
        },
        onDone: (id) => void patchChatShowingDone(key, Number(id), { done: true, unread: false }).catch(() => {}),
        onReopen: (id) => void patchChatShowingDone(key, Number(id), { done: false }).catch(() => {}),
        onSnooze: (id, until) => void snoozeChat(key, Number(id), until).catch(() => {}),
        onWake: (id) => void snoozeChat(key, Number(id), null).catch(() => {}),
        onDesignLibrary: () => openDesignLibrary(key),
        ...(archivable
          ? {
              onArchiveCheck: (id: string, together?: string[]) => scopeArchive.current.check!(key, id, together),
              onArchive: (id: string, mode: ArchiveMode, plan: ArchivePlan, together?: string[]) =>
                scopeArchive.current.archive!(key, id, mode, plan, together),
            }
          : {}),
      };
      scopeActions.current.set(cacheKey, actions);
    }
    return actions;
  };
  const pickChat = useEvent((item: SidebarRecent) => {
    const id = frontChat(item);
    requestSidebarFocus(currentKey, id);
    onPick?.(id, item.label, item.prompt);
  });
  const openScope = useEvent((key: string, id: string) => {
    requestSidebarFocus(key, id);
    onOpenScopeChat?.(key, id);
  });
  const openRailChat = (key: string, id: string) => {
    if (key !== currentKey) return openScope(key, id);
    const item = recents.find((row) => row.id === id);
    if (item) pickChat(item);
  };
  const scopePickers = useRef(new Map<string, (item: SidebarRecent) => void>());
  const pickerFor = (key: string) => {
    let pick = scopePickers.current.get(key);
    if (!pick) {
      pick = (item) => openScope(key, frontChat(item));
      scopePickers.current.set(key, pick);
    }
    return pick;
  };
  const hoverScope = useRef((key: string, id: string) => onHoverChat?.(key, id));
  hoverScope.current = (key: string, id: string) => onHoverChat?.(key, id);
  const scopeHovers = useRef(new Map<string, (item: SidebarRecent) => void>());
  const hoverFor = (key: string) => {
    let hover = scopeHovers.current.get(key);
    if (!hover) {
      hover = (item) => hoverScope.current(key, item.id);
      scopeHovers.current.set(key, hover);
    }
    return hover;
  };
  return { withBeats, actionsFor, pickChat, pickerFor, openRailChat, hoverFor };
}
