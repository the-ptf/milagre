import type { ContextUsage } from "./model";
import { CONTEXT_WARN_PERCENT } from "./usage.ts";

export type CompactButtonDisplay = "always" | "threshold";

export function parseCompactButtonDisplay(value: unknown): CompactButtonDisplay {
  return value === "always" ? "always" : "threshold";
}

export function compactButtonState(
  display: CompactButtonDisplay,
  usage: ContextUsage | undefined,
  supported: boolean,
  threshold = CONTEXT_WARN_PERCENT,
  quiet = false,
) {
  const warning = Boolean(usage && usage.size > 0 && (usage.used / usage.size) * 100 >= threshold);
  return { visible: supported && !quiet && (display === "always" || warning), warning };
}

export type ToolCallDisplay = "compact" | "full";

export const TOOL_CALL_DISPLAYS: { id: ToolCallDisplay; label: string; description: string }[] = [
  { id: "compact", label: "Compact", description: "One line per reply." },
  { id: "full", label: "Full detail", description: "Each call on its own row." },
];

export function parseToolCallDisplay(value: unknown, murilo?: unknown): ToolCallDisplay {
  if (value === "compact" || value === "full") return value;
  return murilo === true ? "full" : "compact";
}

/**
 * List shows every Chat of every Project in a single list, title first; By Project keeps a fold per Project; Tree keeps
 * that fold too, with each Project's Chats by Worktree and each Named Link's member Projects under it.
 */
export type ChatList = "list" | "grouped" | "tree";

export const CHAT_LIST_MODES: { id: ChatList; label: string; description: string }[] = [
  { id: "list", label: "List", description: "Every Chat of every Project, title first, with its state at the row's edge and its Project under the title." },
  { id: "grouped", label: "By Project", description: "A group per Project that folds." },
  { id: "tree", label: "Tree", description: "A group per Project with its Worktrees, and each Link with its Projects under it." },
];

export const CHAT_LIST_TITLE = "Chat list";

export function chatListLabel(value: ChatList): string {
  return CHAT_LIST_MODES.find((mode) => mode.id === value)?.label ?? "List";
}

/** A saved choice; anything else is List. Adding a folder of repositories switches to Tree (treeLayout). */
export function parseChatList(value: unknown): ChatList {
  return value === "grouped" || value === "tree" ? value : "list";
}

/** The layout to switch to once a folder of repositories is added as a Named Link: Tree, unless it is already on. */
export function treeLayout(current: ChatList): ChatList | null {
  return current === "tree" ? null : "tree";
}
