import type { GlassesPrompt } from "@milagre/shared/glasses-mode";
import type { BoardItem } from "./orchestrator-board.ts";
import { answerKey } from "./orchestrator-answers.ts";

function glassesBoardPrompt(item: BoardItem): GlassesPrompt | null {
  if (item.kind === "needs-answer" && item.task.question?.text)
    return { key: answerKey(item), kind: "question", title: item.task.title, text: item.task.question.text };
  if (item.ask?.kind === "approval" && item.ask.request.kind !== "merge")
    return { key: answerKey(item), kind: "approval", title: item.task.title, text: item.ask.request.title };
  if (item.ask?.kind === "question") {
    const question = item.ask.request.questions[0];
    if (!question?.question) return null;
    return { key: answerKey(item), kind: "question", title: item.task.title, text: question.question };
  }
  return null;
}

export function glassesPromptItems(items: readonly BoardItem[]) {
  return items
    .map((item) => ({ item, prompt: glassesBoardPrompt(item) }))
    .filter((entry): entry is { item: BoardItem; prompt: GlassesPrompt } => !!entry.prompt);
}
