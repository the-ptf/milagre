import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import { useIsFocused } from "expo-router";
import type { BoardColumn } from "@milagre/shared/orchestrator";
import { lastAngeloBoard, rememberAngeloView, subscribeAngeloView } from "./orchestrator-home";

export function useAngeloViewFocus(hostId: string | null, tab: BoardColumn | null) {
  const focused = useIsFocused();
  const remember = useEffectEvent(() => rememberAngeloView(hostId, tab));
  useEffect(() => {
    if (focused) remember();
  }, [focused]);
}

export function useAngeloBoardTab(hostId: string | null, hidden: boolean) {
  const tab = useSyncExternalStore(subscribeAngeloView, () => lastAngeloBoard(hostId, false) ?? "running");
  useAngeloViewFocus(hidden ? null : hostId, tab);
  return [tab, (next: BoardColumn) => rememberAngeloView(hostId, next)] as const;
}
