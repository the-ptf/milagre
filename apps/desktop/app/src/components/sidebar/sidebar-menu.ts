import type { ContextMenuEntry } from "../primitives/ContextMenu";
import type { AppSettings } from "../../lib/settings";
import { CHAT_ORDERS } from "../../lib/chat-list.ts";
import { CHAT_LIST_MODES, CHAT_LIST_TITLE } from "@milagre/shared/chat-display";

/** The sidebar's own right-click menu: the Chat list layouts and Chat orders from Settings › General, current one ticked. */
export function sidebarMenuEntries(settings: Pick<AppSettings, "chatList" | "chatOrder">, update: (patch: Partial<AppSettings>) => void): ContextMenuEntry[] {
  return [
    { heading: CHAT_LIST_TITLE },
    ...CHAT_LIST_MODES.map(({ id, label }) => ({ key: `layout-${id}`, label, checked: id === settings.chatList, onSelect: () => update({ chatList: id }) })),
    "divider",
    { heading: "Chat order" },
    ...CHAT_ORDERS.map(({ id, label }) => ({ key: `order-${id}`, label, checked: id === settings.chatOrder, onSelect: () => update({ chatOrder: id }) })),
  ];
}

const NOT_EMPTY = "button, a, input, textarea, select, [contenteditable], [role^='menuitem'], [data-row]";

/** A right-click on the sidebar's background or a plain label, not on a row or control that has its own menu or action. */
export function isSidebarEmptySpace(target: EventTarget | null, handled: boolean): boolean {
  return !handled && target instanceof Element && !target.closest(NOT_EMPTY);
}
