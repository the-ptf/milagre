import type { ContextMenuEntry } from "../primitives/ContextMenu";
import type { AppSettings } from "../../lib/settings";
import { CHAT_LIST_PICKS, CHAT_ORDERS, chatListPatch, chatListPick } from "../../lib/chat-list-pick.ts";
import { CHAT_LIST_TITLE } from "@milagre/shared/chat-display";

type SidebarMenuSettings = Pick<AppSettings, "chatList" | "chatOrder" | "appearance">;

/** The sidebar's own right-click menu: the Chat list layouts and Chat orders from Settings › General, current one ticked. */
export function sidebarMenuEntries(settings: SidebarMenuSettings, update: (patch: Partial<AppSettings>) => void): ContextMenuEntry[] {
  const pick = chatListPick(settings);
  return [
    { heading: CHAT_LIST_TITLE },
    ...CHAT_LIST_PICKS.map(({ id, label }) => ({
      key: `layout-${id}`,
      label,
      checked: id === pick,
      onSelect: () => update(chatListPatch(id, settings.appearance)),
    })),
    "divider",
    { heading: "Chat order" },
    ...CHAT_ORDERS.map(({ id, label }) => ({
      key: `order-${id}`,
      label,
      checked: id === settings.chatOrder,
      onSelect: () => update({ chatOrder: id }),
    })),
  ];
}

const NOT_EMPTY = "button, a, input, textarea, select, [contenteditable], [role^='menuitem'], [data-row]";

/** A right-click on the sidebar's background or a plain label, not on a row or control that has its own menu or action. */
export function isSidebarEmptySpace(target: EventTarget | null, handled: boolean): boolean {
  return !handled && target instanceof Element && !target.closest(NOT_EMPTY);
}
