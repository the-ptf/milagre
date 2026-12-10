import type { ChatList } from "@milagre/shared/chat-display";
import type { Appearance } from "@milagre/shared/appearance";
import type { ChatOrder } from "./chat-list";

/** Title first is One list with edge rows (appearance.sidebarRows), so the four sidebar layouts map onto two settings. */
export type ChatListPick = ChatList | "title-first";

export const CHAT_LIST_PICKS: { id: ChatListPick; label: string; description: string }[] = [
  { id: "list", label: "One list", description: "Newest first, Project on each row." },
  { id: "title-first", label: "Title first", description: "One list with each Chat's state at the row's edge, Project and PR under the title." },
  { id: "grouped", label: "By Project", description: "A group per Project that folds." },
  { id: "tree", label: "Tree", description: "Each Project with its Worktrees, each Link with its Projects." },
];

export const CHAT_ORDERS: { id: ChatOrder; label: string }[] = [
  { id: "created", label: "Newest Chat first" },
  { id: "recent", label: "Latest message first" },
];

export function chatListPick({ chatList, appearance }: { chatList: ChatList; appearance: Appearance }): ChatListPick {
  return chatList === "list" && appearance.sidebarRows === "edge" ? "title-first" : chatList;
}

export function chatListPatch(pick: ChatListPick, appearance: Appearance): { chatList: ChatList; appearance?: Appearance } {
  if (pick !== "title-first" && pick !== "list") return { chatList: pick };
  return { chatList: "list", appearance: { ...appearance, sidebarRows: pick === "title-first" ? "edge" : "classic" } };
}
