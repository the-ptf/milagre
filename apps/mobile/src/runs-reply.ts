import { clearResolvedQuestionSelections } from "@milagre/shared/question-composer";
import { reconcileState } from "@milagre/shared/reconcile";
import type { Runs, RunsReply } from "./client.ts";

export class PendingQuestions {
  private latest?: { key: string; seq: number; epoch?: string };

  sync(key: string, { runs, seq = 0, epoch }: Runs) {
    if (this.latest?.key === key && this.latest.epoch === epoch && seq < this.latest.seq) return;
    this.latest = { key, seq, epoch };
    clearResolvedQuestionSelections(key, runs);
  }
}

export function mergeRunsReply(current: Runs, reply: RunsReply): Runs {
  if (current.epoch && reply.epoch && current.epoch !== reply.epoch) return current;
  if ((reply.seq ?? 0) < (current.seq ?? 0)) return current;
  const epoch = current.epoch ?? reply.epoch;
  if (reply.detailChats === undefined) return reconcileState(current, epoch ? { ...reply, epoch } : reply);
  const runs: Runs["runs"] = {};
  for (const [key, summary] of Object.entries(reply.summaries ?? {})) runs[key] = { ...summary, text: "", steps: [] };
  Object.assign(runs, reply.runs);
  return reconcileState(current, { seq: reply.seq, runs, ...(epoch && { epoch }) });
}
