import { computerOfKey, unqualifyKey } from "@milagre/shared/chat-scopes";

let focused: string | null = null;

export const setFocusedChat = (key: string | null) => {
  focused = key;
};

/** The Chat in view, as the given computer names it: its processes are never idle. */
export const focusedOn = (computerId: string): string[] => (focused && computerOfKey(focused) === computerId ? [unqualifyKey(focused)] : []);
