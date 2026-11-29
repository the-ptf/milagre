import { useEffect, useSyncExternalStore } from "react";
import { Alert02Icon, Delete02Icon, Tick02Icon, Undo02Icon } from "@hugeicons/core-free-icons";
import { toastMs, toneOf, undoHistory, type ToastKind } from "@milagre/shared/undo-history";

/**
 * The phone's undo history is the shared one (desktop's too): the Chat list's Done, Reopen and pins, deletions
 * (archive.ts), and Done on the Chat screen. Each toast's Undo and Redo walk it, and an iPad's ⌘Z / ⇧⌘Z while the toast
 * shows.
 */
export { undoHistory };

const ICONS: Record<ToastKind, typeof Tick02Icon> = { done: Tick02Icon, deleted: Delete02Icon, undone: Undo02Icon, failed: Alert02Icon };

export function useHistoryToast(place: string) {
  const toast = useSyncExternalStore(undoHistory.subscribe, undoHistory.toast);
  const shown = toast?.place === place ? toast : null;
  const tone = toneOf(shown?.kind);
  const ms = toastMs({ tone, action: !!shown?.button });
  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => undoHistory.dismiss(shown.id), ms);
    return () => clearTimeout(timer);
  }, [shown, ms]);
  if (!shown) return null;
  return {
    id: shown.id,
    text: shown.text,
    icon: shown.kind && ICONS[shown.kind],
    tone,
    ms,
    action:
      shown.button === "undo"
        ? { label: "Undo", onPress: () => void undoHistory.undo() }
        : shown.button === "redo"
          ? { label: "Redo", onPress: () => void undoHistory.redo() }
          : undefined,
  };
}
