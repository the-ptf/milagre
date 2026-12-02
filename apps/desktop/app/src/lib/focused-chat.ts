import { computerOfKey, unqualifyKey } from "@milagre/shared/chat-scopes";

let focused: string[] = [];

/** The Chats in view: the one focused and any shown beside it. Their processes are never idle. */
export const setFocusedChats = (keys: Array<string | null>) => {
  focused = keys.filter((key): key is string => Boolean(key));
};

/** The Chats in view that belong to the given computer, as that computer names them. */
export const focusedOn = (computerId: string): string[] => focused.filter((key) => computerOfKey(key) === computerId).map(unqualifyKey);
