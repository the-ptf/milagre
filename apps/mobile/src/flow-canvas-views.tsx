import { useState } from "react";
import type { FlowRun, RoutineRun } from "@milagre/shared/model";
import { currentStep, failedStep, runRows } from "@milagre/shared/routine-flows";
import type { CanvasMark } from "./flow-canvas";
import { stepRunLine, triggerRunLine } from "./flow-looks";

/** The step a Run's canvas shows below it: the one picked, else the one waiting, failed or last done. */
export function useRunCanvas(run: RoutineRun | undefined, now: number) {
  const flow: FlowRun | undefined = run?.flow;
  const [picked, setPicked] = useState<string | null>(null);
  const rows = runRows(flow);
  const stepRows = new Map(rows.flatMap((row) => (row.kind === "step" ? [[row.step.id, row] as const] : [])));
  const lastDone = rows.findLast((row) => row.kind === "step" && row.status === "done");
  const fallback = currentStep(flow)?.id ?? (flow ? failedStep(flow)?.id : undefined) ?? (lastDone?.kind === "step" ? lastDone.step.id : "trigger");
  const shown = picked ?? fallback;
  const mark = (id: string): CanvasMark | undefined => {
    if (!run) return undefined;
    if (id === "trigger") return { status: "done", text: triggerRunLine(run), run: null };
    const row = stepRows.get(id);
    return row ? { status: row.status, text: stepRunLine(row, now), run: row.run } : undefined;
  };
  return { shown, shownRow: stepRows.get(shown), mark, pick: setPicked };
}
