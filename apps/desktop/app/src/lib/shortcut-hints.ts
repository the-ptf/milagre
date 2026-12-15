import { useSyncExternalStore } from "react";

export const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.userAgent);
export const shortcutModifier = isMac ? "⌘" : "Ctrl+";
export const isWindows = typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent);
/** How copy names the computer this window runs on, so a Windows or Linux user never reads "Mac". */
export const thisComputer = isMac ? "this Mac" : "this computer";
export const ThisComputer = isMac ? "This Mac" : "This computer";
export const computerNoun = isMac ? "Mac" : "computer";
/** The app that shows a folder: Finder, File Explorer, or the file manager of a Linux desktop. */
export const fileManager = isMac ? "Finder" : isWindows ? "File Explorer" : "file manager";

type Modifiers = Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey">;
const modifiers = new Set(["Meta", "Control", "Alt", "Shift"]);
let held: Modifiers | null = null;
const listeners = new Set<() => void>();

function setHeld(next: Modifiers | null) {
  if (held === next) return;
  held = next;
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) {
    window.addEventListener("keydown", keydown, true);
    window.addEventListener("keyup", keyup, true);
    window.addEventListener("blur", reset);
    window.addEventListener("pointerdown", reset, true);
    document.addEventListener("visibilitychange", reset);
  }
  return () => {
    listeners.delete(notify);
    if (listeners.size) return;
    window.removeEventListener("keydown", keydown, true);
    window.removeEventListener("keyup", keyup, true);
    window.removeEventListener("blur", reset);
    window.removeEventListener("pointerdown", reset, true);
    document.removeEventListener("visibilitychange", reset);
    held = null;
  };
}

function reset() {
  setHeld(null);
}

function updateModifiers({ metaKey, ctrlKey, altKey, shiftKey }: Modifiers) {
  setHeld(metaKey || ctrlKey || altKey || shiftKey ? { metaKey, ctrlKey, altKey, shiftKey } : null);
}

function keydown(event: KeyboardEvent) {
  if (!modifiers.has(event.key) || event.isComposing) return reset();
  if (!event.repeat) updateModifiers(event);
}

function keyup(event: KeyboardEvent) {
  if (held) updateModifiers(event);
}

function primaryModifierOnly({ metaKey, ctrlKey, altKey, shiftKey }: Modifiers) {
  return !altKey && !shiftKey && (isMac ? metaKey && !ctrlKey : ctrlKey && !metaKey);
}

/** Capture-phase listeners also see releases inside dialogs that consume keyboard events. */
export function useShortcutHints(matches: (keys: Modifiers) => boolean = primaryModifierOnly) {
  return useSyncExternalStore(
    subscribe,
    () => held !== null && matches(held),
    () => false,
  );
}
