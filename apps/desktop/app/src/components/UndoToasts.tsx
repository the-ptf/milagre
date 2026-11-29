import { useEffect, useSyncExternalStore } from "react";
import { Alert02Icon, Delete02Icon, Tick02Icon, Undo02Icon } from "@hugeicons/core-free-icons";
import { toneOf } from "@milagre/shared/undo-history";
import { isModalOpen } from "../lib/modal";
import { isMac } from "../lib/shortcut-hints";
import { showToast } from "../lib/toast";
import { undoHistory, undoKey, type ToastKind } from "../lib/undo-history";

const SHORTCUTS = isMac ? { undo: "⌘Z", redo: "⇧⌘Z" } : { undo: "Ctrl+Z", redo: "Ctrl+Shift+Z" };
const KEYS = isMac ? { undo: "Meta+Z", redo: "Shift+Meta+Z" } : { undo: "Control+Z", redo: "Control+Shift+Z" };
const ICONS: Record<ToastKind, typeof Tick02Icon> = { done: Tick02Icon, deleted: Delete02Icon, undone: Undo02Icon, failed: Alert02Icon };

/** Shows the undo history's toasts in the Chat's toast stack and owns ⌘Z / ⇧⌘Z outside fields, menus and dialogs. */
export function UndoToasts() {
  const toast = useSyncExternalStore(undoHistory.subscribe, undoHistory.toast);

  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      const step = undoKey(event, isMac);
      if (!step || document.documentElement.hasAttribute("data-popover-open") || isModalOpen()) return;
      if (step === "undo" ? undoHistory.undo() : undoHistory.redo()) event.preventDefault();
    };
    window.addEventListener("keydown", keyDown);
    return () => window.removeEventListener("keydown", keyDown);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const button = toast.button;
    return showToast({
      text: toast.text,
      tone: toneOf(toast.kind),
      icon: toast.kind && ICONS[toast.kind],
      attrs: { "data-chat-toast": "" },
      actions: button
        ? [
            {
              label: button === "undo" ? "Undo" : "Redo",
              shortcut: SHORTCUTS[button],
              keyshortcuts: KEYS[button],
              attrs: button === "undo" ? { "data-chat-toast-undo": "" } : { "data-chat-toast-redo": "" },
              onClick: () => (button === "undo" ? undoHistory.undo() : undoHistory.redo()),
            },
          ]
        : undefined,
      onEnd: () => undoHistory.dismiss(toast.id),
    });
  }, [toast]);

  return null;
}
