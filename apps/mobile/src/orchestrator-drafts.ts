import type { OrchestratorMessage, OrchestratorTask } from "@milagre/shared/orchestrator";

const drafts = new Map<string, string>();

/** Where the Other text typed for one computer's question to one task is kept, apart from every other question. */
export const draftKey = (host: string, task: Pick<OrchestratorTask, "id">, question: string) => `${host}\n${task.id}\n${question}`;

export const readDraft = (key: string) => drafts.get(key) ?? "";

export function writeDraft(key: string, text: string) {
  if (text) drafts.set(key, text);
  else drafts.delete(key);
}

/**
 * Forgets this computer's Other drafts for tasks it reports ended: a `cancelled` event in the thread, or a task listed
 * in another state. A task only hidden while a Cancel is in flight is neither, so a failed cancel keeps its draft.
 */
export function dropEndedDrafts(host: string, messages: readonly OrchestratorMessage[], tasks: readonly OrchestratorTask[]) {
  const ended = new Set([
    ...messages.flatMap((message) => (message.kind === "cancelled" && message.taskId ? [message.taskId] : [])),
    ...tasks.flatMap((task) => (task.state === "needs-answer" ? [] : [task.id])),
  ]);
  for (const key of drafts.keys()) {
    const [owner, taskId] = key.split("\n");
    if (owner === host && ended.has(taskId!)) drafts.delete(key);
  }
}
