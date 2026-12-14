import { clearResolvedQuestionSelections } from "@milagre/shared/question-composer";
import { reconcileState } from "@milagre/shared/reconcile";
import type { Runs, RunsReply } from "./client.ts";

export class PendingQuestions {
  private latest?: { key: string; seq: number };

  sync(key: string, { runs, seq = 0 }: Runs) {
    if (this.latest?.key === key && seq < this.latest.seq) return;
    this.latest = { key, seq };
    clearResolvedQuestionSelections(key, runs);
  }
}

export function mergeRunsReply(current: Runs, reply: RunsReply): Runs {
  if ((reply.seq ?? 0) < (current.seq ?? 0)) return current;
  if (reply.detailChats === undefined) return reconcileState(current, reply);
  const runs: Runs["runs"] = {};
  for (const [key, summary] of Object.entries(reply.summaries ?? {})) runs[key] = { ...summary, text: "", steps: [] };
  Object.assign(runs, reply.runs);
  return reconcileState(current, { seq: reply.seq, runs });
}
