import { useEffect, useRef, useSyncExternalStore } from "react";
import { useIsFocused } from "expo-router";
import type { BoardColumn } from "@milagre/shared/orchestrator";
import { lastAngeloBoard, rememberAngeloView, subscribeAngeloView } from "./orchestrator-home";
import type { OrchestratorState } from "./orchestrator-store";

function useAngeloViewFocus(hostId: string | null, tab: BoardColumn | null, ready: boolean) {
  const focused = useIsFocused();
  const focus = useRef<{ pendingHost: string | null } | null>(null);
  useEffect(() => {
    if (!focused) {
      focus.current = null;
      return;
    }
    focus.current ??= { pendingHost: hostId };
    if (focus.current.pendingHost !== hostId) focus.current.pendingHost = null;
    if (!ready || !focus.current.pendingHost) return;
    rememberAngeloView(focus.current.pendingHost, tab);
    focus.current.pendingHost = null;
  }, [focused, hostId, ready, tab]);
}

export function useAngeloChatFocus(hostId: string | null, { snapshot, confirmed, noConversation }: OrchestratorState) {
  useAngeloViewFocus(hostId, null, confirmed && !!snapshot?.settings.enabled && !noConversation);
}

export function useAngeloBoardTab(hostId: string | null, hidden: boolean) {
  const tab = useSyncExternalStore(subscribeAngeloView, () => lastAngeloBoard(hostId, false) ?? "running");
  useAngeloViewFocus(hostId, tab, !hidden);
  return [tab, (next: BoardColumn) => rememberAngeloView(hostId, next)] as const;
}
