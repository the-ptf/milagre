import { taskDoneAt, type OrchestratorTask } from "@milagre/shared/orchestrator";
import { todayAsk, todayPlace, type TodayTask } from "@milagre/shared/orchestrator-today";
import type { TaskCard } from "./orchestrator-board.ts";

/** A routing message is not a task yet, as in the Board's lists. */
export function todayTasks(cards: readonly TaskCard[]): TodayTask[] {
  return cards
    .filter((card) => card.task.state !== "routing")
    .map((card) => ({
      id: card.task.id,
      title: card.task.title,
      projectPath: card.task.projectPath,
      ...todayPlace(card.task, card),
      ask: todayAsk(card.ask, card.key),
      question: card.task.question?.text ?? null,
      detail: card.detail,
      since: card.column === "needs" ? (card.session?.summary?.lastAt ?? card.task.createdAt) : card.task.createdAt,
      doneAt: taskDoneAt(card.session),
    }));
}

/** What the owner asked Angelo, so an issue whose link is in one has already been given. */
export const taskRequests = (tasks: readonly Pick<OrchestratorTask, "prompt" | "request">[]): string[] =>
  tasks.flatMap((task) => [task.prompt, ...(task.request ? [task.request] : [])]);
