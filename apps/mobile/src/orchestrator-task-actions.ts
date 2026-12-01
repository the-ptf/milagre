import type { BoardItem } from "./orchestrator-board.ts";

export const DELETE_MESSAGE = "This stops its agent and deletes its Chat. Its Worktree and branch stay.";

export type TaskQuickAction = {
  id: "cancel" | "remove" | "delete";
  title: string;
  method: "orchestrator:task:undo" | "orchestrator:task:cancel" | "orchestrator:task:dismiss" | "orchestrator:task:delete";
  confirm: { title: string; message: string; action: string; keep?: string };
};

/** What a swipe or a touch and hold offers on a task row, the same choices the task's own sheet gives, mildest first. */
export function taskQuickActions(item: Pick<BoardItem, "kind" | "column" | "task">): TaskQuickAction[] {
  const { kind, column, task } = item;
  const actions: TaskQuickAction[] = [];
  if (kind === "deciding" || kind === "waiting" || kind === "needs-answer")
    actions.push({
      id: "cancel",
      title: "Cancel",
      method: kind === "deciding" ? "orchestrator:task:undo" : "orchestrator:task:cancel",
      confirm: { title: `Cancel ${task.title}?`, message: "It won't start, and it leaves the list.", action: "Cancel task", keep: "Keep it" },
    });
  if (kind === "failed" || kind === "needs-project" || column === "done")
    actions.push({
      id: "remove",
      title: "Remove",
      method: "orchestrator:task:dismiss",
      confirm: {
        title: `Remove ${task.title}?`,
        message: task.sessionId === null ? "It leaves the list." : "It leaves the list. Its Chat stays.",
        action: "Remove",
      },
    });
  if (kind === "chat" || kind === "loading" || kind === "remote")
    actions.push({
      id: "delete",
      title: "Delete",
      method: "orchestrator:task:delete",
      confirm: { title: `Delete ${task.title}?`, message: DELETE_MESSAGE, action: "Delete" },
    });
  return actions;
}
