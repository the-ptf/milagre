import type { TodayTask } from "@milagre/shared/orchestrator-today";
import { todayAsk, todayPlace } from "@milagre/shared/orchestrator-today";
import type { BoardItem } from "./orchestrator-board.ts";

const KIND: Record<string, string> = { "needs-answer": "answer", "needs-project": "pick-project" };

/** A Board card as Today's data contract reads it. Chat asks are dropped by the Board itself until Angelo's snapshot is confirmed. */
function todayTask(item: BoardItem): TodayTask {
  const { task } = item;
  return {
    id: task.id,
    title: task.title,
    projectPath: task.projectPath,
    ...todayPlace(task, { column: item.column, kind: KIND[item.kind] ?? item.kind }),
    ask: todayAsk(item.ask, task.projectPath && task.sessionId !== null ? `${task.projectPath}#${task.sessionId}` : null),
    question: task.question?.text ?? null,
    detail: item.detail,
    since: task.createdAt || null,
    doneAt: item.doneAt ?? null,
  };
}

/** A routing message is not a task yet, as in the Board's lists. */
export const todayTasks = (items: readonly BoardItem[]): TodayTask[] => items.filter((item) => item.task.state !== "routing").map(todayTask);

/** "Tuesday, 15 December". */
export const todayDate = (now: number) => {
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", options).format(now);
  return `${part({ weekday: "long" })}, ${part({ day: "numeric" })} ${part({ month: "long" })}`;
};
