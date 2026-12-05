import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type RefObject } from "react";
import { Platform, TextInput, findNodeHandle, type TextInputInstance, type TextInputProps } from "react-native";
import { requireOptionalNativeModule, type EventSubscription } from "expo-modules-core";
import { useKeyboardState } from "react-native-keyboard-controller";
import {
  evaluateWhen,
  keybindingCommand,
  parseKey,
  parseWhen,
  type KeybindingCommandId,
  type KeybindingRule,
  type WhenContext,
} from "@milagre/shared/keybindings";
import { undoHistory } from "./undo-history";

const INPUTS: Record<string, string> = {
  arrowleft: "UIKeyInputLeftArrow",
  arrowright: "UIKeyInputRightArrow",
  arrowup: "UIKeyInputUpArrow",
  arrowdown: "UIKeyInputDownArrow",
  escape: "UIKeyInputEscape",
  enter: "\r",
  tab: "\t",
  space: " ",
  backspace: "\b",
  delete: "UIKeyInputDelete",
  home: "UIKeyInputHome",
  end: "UIKeyInputEnd",
  pageup: "UIKeyInputPageUp",
  pagedown: "UIKeyInputPageDown",
};
const IPAD: WhenContext = { isIpad: true };

/**
 * The hardware keyboard shortcuts: the rules of the Mac's keybindings.json for the commands an iPad has (`mobile` in
 * the catalog), whose `when` holds on an iPad. Holding ⌘ lists them by title. An id is `<command>#<n>`.
 */
function hardwareShortcuts(rules: readonly KeybindingRule[]): Shortcut[] {
  return rules.flatMap((rule, index) => {
    const command = keybindingCommand(rule.command);
    const shortcut = parseKey(rule.key);
    if (!command?.mobile || !shortcut || shortcut.key === "fn") return [];
    if (rule.when) {
      const tree = parseWhen(rule.when);
      if (!tree || !evaluateWhen(tree, IPAD)) return [];
    }
    const input = INPUTS[shortcut.key] ?? (/^f([0-9]+)$/.test(shortcut.key) ? `UIKeyInputF${shortcut.key.slice(1)}` : shortcut.key);
    const modifiers = [
      ...(shortcut.mod || shortcut.meta ? ["command"] : []),
      ...(shortcut.ctrl ? ["control"] : []),
      ...(shortcut.alt ? ["alt"] : []),
      ...(shortcut.shift ? ["shift"] : []),
    ];
    return [{ id: `${rule.command}#${index}`, input, modifiers, title: command.title }];
  });
}

const commandOf = (id: string) => id.split("#")[0] as KeybindingCommandId;

type Shortcut = { id: string; input: string; modifiers: readonly string[]; title: string };
type HardwareKeysModule = {
  addListener(event: "returnKey", listener: (event: { target: number; action: number }) => void): EventSubscription;
  addListener(event: "shortcut", listener: (event: { id: string; action?: number }) => void): EventSubscription;
  setKeyAction: (binding: string, action: number | null) => void;
  attachReturnAsync: (target: number, binding: string) => Promise<boolean>;
  detachReturnAsync: (target: number) => Promise<void>;
  setShortcutsAsync: (shortcuts: Shortcut[]) => Promise<void>;
};
// Builds older than the iPad one have no module: Return keeps adding a line and there are no shortcuts.
const native = Platform.OS === "ios" ? requireOptionalNativeModule<HardwareKeysModule>("MilagreHardwareKeys") : null;
/** Whether Return, Tab and the arrows reach the app from a hardware keyboard: iOS builds with the module, never Android. */
export const HARDWARE_KEYS = native !== null;

export function chatShortcutIndex(command: KeybindingCommandId) {
  const match = /^chat\.jump\.([1-9])$/.exec(command);
  return match ? Number(match[1]) - 1 : null;
}

export function useHardwareShortcuts(rules: readonly KeybindingRule[], onShortcut: (command: KeybindingCommandId) => void) {
  const latest = useRef(onShortcut);
  const history = useUndoShortcuts();
  const commentKeys = useSyncExternalStore(subscribeFieldKeys, commentKeysSnapshot);
  const menuKeysOffered = useSyncExternalStore(subscribeFieldKeys, menuKeysSnapshot);
  useEffect(() => {
    latest.current = onShortcut;
  }, [onShortcut]);
  useEffect(() => {
    if (!native) return;
    const subscription = native.addListener("shortcut", ({ id, action }) => {
      if (commentShortcuts.some((shortcut) => shortcut.id === id)) commentSend?.();
      else if (id === "menu.pick" || id === "menu.up" || id === "menu.down") pressMenuKey(id, action);
      else if (id === UNDO.id) undoHistory.undo();
      else if (id === REDO.id) undoHistory.redo();
      else if (keybindingCommand(commandOf(id))?.mobile) latest.current(commandOf(id));
    });
    return () => {
      subscription.remove();
      void native.setShortcutsAsync([]).catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (native) void native.setShortcutsAsync([...hardwareShortcuts(rules), ...history, ...commentKeys, ...menuKeysOffered]).catch(() => {});
  }, [rules, history, commentKeys, menuKeysOffered]);
}

const commentShortcuts: Shortcut[] = [
  { id: "comment.send", input: "\r", modifiers: ["command"], title: "Send comments" },
  { id: "comment.send.control", input: "\r", modifiers: ["control"], title: "Send comments" },
];
let commentSend: (() => void) | null = null;
const fieldKeyListeners = new Set<() => void>();
const subscribeFieldKeys = (listener: () => void) => {
  fieldKeyListeners.add(listener);
  return () => {
    fieldKeyListeners.delete(listener);
  };
};
const commentKeysSnapshot = () => (commentSend ? commentShortcuts : NO_SHORTCUTS);

/** Offer send only while a comment field owns the keyboard. Reuses the installed native shortcut module. */
export function useCommentSendKey(active: boolean, onSend: () => void) {
  const latest = useRef(onSend);
  useEffect(() => {
    latest.current = onSend;
  }, [onSend]);
  useEffect(() => {
    if (!active) return;
    const send = () => latest.current();
    commentSend = send;
    fieldKeyListeners.forEach((listener) => listener());
    return () => {
      if (commentSend === send) commentSend = null;
      fieldKeyListeners.forEach((listener) => listener());
    };
  }, [active]);
}

export type MenuKey = "up" | "down" | "pick";
type MenuOwner = { arrowAction: number; pickAction: number; press: (key: MenuKey) => void };
let menuOwner: MenuOwner | null = null;
let nextKeyAction = 0;
const menuShortcuts: Shortcut[] = [
  { id: "menu.up", input: "UIKeyInputUpArrow", modifiers: [], title: "Previous suggestion" },
  { id: "menu.down", input: "UIKeyInputDownArrow", modifiers: [], title: "Next suggestion" },
  { id: "menu.pick", input: "\t", modifiers: [], title: "Pick suggestion" },
];
const menuKeysSnapshot = () => (menuOwner ? menuShortcuts : NO_SHORTCUTS);

/** A menu key reaches only the menu it was offered for: one already in flight when another menu took over is dropped. */
function pressMenuKey(id: `menu.${MenuKey}`, action?: number) {
  const key = id === "menu.pick" ? "pick" : id === "menu.up" ? "up" : "down";
  if (menuOwner && action === (key === "pick" ? menuOwner.pickAction : menuOwner.arrowAction)) menuOwner.press(key);
}

/**
 * ↑ and ↓ move the selection of the composer's `/` or `@` menu and Tab picks it, offered only while that menu is open:
 * a hardware shortcut wins over the focused field's own key, so offering it for longer would take the arrows from the
 * field. Return goes through useReturnKey.
 */
export function useMenuKeys(tokenKey: string | null, selectedKey: string | null, onKey: (key: MenuKey) => void) {
  const latest = useRef(onKey);
  const registered = useRef<MenuOwner | null>(null);
  const open = tokenKey !== null;
  useLayoutEffect(() => {
    latest.current = onKey;
  }, [onKey]);
  useLayoutEffect(() => {
    if (!open) return;
    const owner: MenuOwner = { arrowAction: 0, pickAction: 0, press: (key) => latest.current(key) };
    registered.current = menuOwner = owner;
    fieldKeyListeners.forEach((listener) => listener());
    return () => {
      registered.current = null;
      if (menuOwner !== owner) return;
      menuOwner = null;
      for (const shortcut of menuShortcuts) native?.setKeyAction(shortcut.id, null);
      fieldKeyListeners.forEach((listener) => listener());
    };
  }, [open]);
  useLayoutEffect(() => {
    const owner = registered.current;
    if (!owner || menuOwner !== owner) return;
    owner.arrowAction = ++nextKeyAction;
    native?.setKeyAction("menu.up", owner.arrowAction);
    native?.setKeyAction("menu.down", owner.arrowAction);
  }, [tokenKey]);
  useLayoutEffect(() => {
    const owner = registered.current;
    if (!owner || menuOwner !== owner) return;
    owner.pickAction = ++nextKeyAction;
    native?.setKeyAction("menu.pick", owner.pickAction);
  }, [tokenKey, selectedKey]);
}

const UNDO: Shortcut = { id: "history.undo", input: "z", modifiers: ["command"], title: "Undo" };
const REDO: Shortcut = { id: "history.redo", input: "z", modifiers: ["command", "shift"], title: "Redo" };
const NO_SHORTCUTS: Shortcut[] = [];

/**
 * ⌘Z / ⇧⌘Z for the undo history, offered only while its toast shows Undo or Redo and no text field has the keyboard: a
 * hardware shortcut wins over the focused field's own key, so offering it for longer would take ⌘Z from the composer.
 */
function useUndoShortcuts(): Shortcut[] {
  const toast = useSyncExternalStore(undoHistory.subscribe, undoHistory.toast);
  const open = !!toast?.button && !TextInput.State.currentlyFocusedInput();
  const undo = open && undoHistory.canUndo();
  const redo = open && undoHistory.canRedo();
  return useMemo(() => (undo || redo ? [...(undo ? [UNDO] : []), ...(redo ? [REDO] : [])] : NO_SHORTCUTS), [undo, redo]);
}

/**
 * Return on a hardware keyboard calls `onReturn` instead of adding a line, as Enter sends on desktop. Shift+Return still
 * adds one, and so does the on-screen keyboard's return key. Call `attach` on the field's layout and focus. Change
 * `actionKey` when Return takes on a different meaning to discard keypresses captured for the previous action.
 */
export function useReturnKey(ref: RefObject<TextInputInstance | null>, onReturn?: () => void, actionKey?: string) {
  const binding = useRef("");
  const action = useRef(0);
  const target = useRef<number | null>(null);
  const latest = useRef(onReturn);
  const revision = useRef(0);
  const retryFrame = useRef<number | null>(null);
  const enabled = Boolean(onReturn);
  useLayoutEffect(() => {
    latest.current = onReturn;
  }, [onReturn]);
  const attach = useCallback(() => {
    if (!native || !enabled) return;
    const current = ++revision.current;
    if (retryFrame.current !== null) cancelAnimationFrame(retryFrame.current);
    retryFrame.current = null;
    const attempt = (remaining: number) => {
      if (revision.current !== current) return;
      const tag = findNodeHandle(ref.current) ?? null;
      const retry = () => {
        if (revision.current !== current) return;
        target.current = null;
        if (remaining > 0)
          retryFrame.current = requestAnimationFrame(() => {
            retryFrame.current = null;
            attempt(remaining - 1);
          });
      };
      if (tag === null) {
        if (target.current !== null) void native.detachReturnAsync(target.current).catch(() => {});
        retry();
        return;
      }
      if (target.current !== null && target.current !== tag) void native.detachReturnAsync(target.current).catch(() => {});
      target.current = tag;
      // Fabric can replace the backing UITextView without replacing the React tag. Bind again on focus/layout instead
      // of treating a cached tag as proof of attachment. A layout can also arrive before the native view is registered.
      void native.attachReturnAsync(tag, binding.current).then((attached) => {
        if (!attached) retry();
      }, retry);
    };
    attempt(2);
  }, [ref, enabled]);
  useLayoutEffect(() => {
    if (!native || !enabled) return;
    binding.current = `return.${++nextKeyAction}`;
    const subscription = native.addListener("returnKey", (event) => {
      if (event.target === target.current && event.action === action.current) latest.current?.();
    });
    attach();
    return () => {
      native.setKeyAction(binding.current, null);
      revision.current++;
      if (retryFrame.current !== null) cancelAnimationFrame(retryFrame.current);
      retryFrame.current = null;
      subscription.remove();
      if (target.current !== null) void native.detachReturnAsync(target.current).catch(() => {});
      target.current = null;
    };
  }, [enabled, attach]);
  useLayoutEffect(() => {
    if (!native || !enabled) return;
    action.current = ++nextKeyAction;
    native.setKeyAction(binding.current, action.current);
  }, [actionKey, enabled, attach]);
  return { attach };
}

const IS_IPAD = Platform.OS === "ios" && Platform.isPad;
/**
 * Taller than the bar of shortcuts an iPad shows over a hardware keyboard (about 55-70pt), shorter than any on-screen
 * keyboard: what tells the two apart.
 */
const ON_SCREEN_KEYBOARD_MIN = 150;

/**
 * The return key of an iPad's on-screen keyboard sends, as Enter does on desktop. That keyboard can't say whether Shift was
 * down, so a new line comes from a hardware keyboard's Shift+Return (or a paste): while only the shortcut bar shows, the
 * field keeps adding lines and useReturnKey sends on Return. An iPhone's return key adds a line, as before.
 */
export function useOnScreenReturn(onReturn?: () => void, actionKey?: string): Pick<TextInputProps, "returnKeyType" | "submitBehavior" | "onSubmitEditing"> {
  const onScreen = useKeyboardState((state) => state.isVisible && state.height >= ON_SCREEN_KEYBOARD_MIN);
  const enabled = IS_IPAD && onScreen && Boolean(onReturn);
  const actionStart = useRef(Infinity);
  useLayoutEffect(() => {
    if (!enabled || actionKey === undefined) return;
    // Fabric timestamps submit events on the native performance.now() clock before queuing them for JavaScript.
    actionStart.current = performance.now();
    return () => {
      actionStart.current = Infinity;
    };
  }, [enabled, actionKey]);
  if (!IS_IPAD || !onReturn) return {};
  // The key reads Send from the start: switching its label while the keyboard is up waits for the next focus.
  return {
    returnKeyType: "send",
    submitBehavior: onScreen ? "submit" : "newline",
    onSubmitEditing: onScreen
      ? (event) => {
          if (actionKey === undefined || event.timeStamp > actionStart.current) onReturn();
        }
      : undefined,
  };
}
