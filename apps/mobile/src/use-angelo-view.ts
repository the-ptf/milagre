import { useEffect, useRef, useSyncExternalStore } from "react";
import { router, useIsFocused } from "expo-router";
import type { BoardColumn } from "@milagre/shared/orchestrator";
import { lastAngeloBoard, rememberAngeloView, subscribeAngeloView } from "./orchestrator-home";
import type { OrchestratorState } from "./orchestrator-store";

type BoardRestore = "skip" | "wait" | "open";

function boardRestore({ confirmed, savedSettings, snapshot }: OrchestratorState): BoardRestore {
  if (!confirmed || !!savedSettings?.boardHidden !== !!snapshot?.settings.boardHidden) return "wait";
  return savedSettings?.boardHidden ? "skip" : "open";
}

function useAngeloViewFocus(hostId: string | null, tab: BoardColumn | null, ready: boolean, restore: BoardRestore = "skip") {
  const focused = useIsFocused();
  const first = useRef(true);
  const focus = useRef<{ pendingHost: string | null } | null>(null);
  useEffect(() => {
    if (!focused) {
      if (focus.current) first.current = false;
      focus.current = null;
      return;
    }
    focus.current ??= { pendingHost: hostId };
    if (focus.current.pendingHost !== hostId) focus.current.pendingHost = null;
    if (!focus.current.pendingHost) return;
    if (first.current && lastAngeloBoard(hostId, restore === "skip")) {
      if (restore === "wait") return;
      router.push("/orchestrator-board");
    } else if (ready) rememberAngeloView(focus.current.pendingHost, tab);
    else return;
    focus.current.pendingHost = null;
  }, [focused, hostId, ready, restore, tab]);
  return focused;
}

export function useAngeloChatFocus(hostId: string | null, state: OrchestratorState, restoreBoard: boolean) {
  const enabled = !!state.savedSettings?.enabled && !!state.snapshot?.settings.enabled;
  const restore = restoreBoard && enabled ? boardRestore(state) : "skip";
  useAngeloViewFocus(hostId, null, enabled && !state.noConversation, restore);
}

export function useAngeloBoardTab(hostId: string | null, hidden: boolean) {
  const tab = useSyncExternalStore(subscribeAngeloView, () => lastAngeloBoard(hostId, false) ?? "running");
  const focused = useAngeloViewFocus(hostId, tab, !hidden);
  useEffect(() => {
    if (!focused || !hidden) return;
    if (router.canGoBack()) router.back();
    else router.replace("/orchestrator");
  }, [focused, hidden]);
  return [
    tab,
    (next: BoardColumn) => {
      if (!hidden) rememberAngeloView(hostId, next);
    },
  ] as const;
}
