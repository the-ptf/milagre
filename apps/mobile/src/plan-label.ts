import { currentPhase, PHASE_LABELS, taskCounts } from "@milagre/shared/chat-plan";
import type { ChatPlan } from "@milagre/shared/model";

export { PHASE_LABELS };

export function planPillLabel(plan: ChatPlan | undefined): string | null {
  if (!plan) return null;
  const { done, total } = taskCounts(plan.tasks);
  if (total) return `${done}/${total}`;
  const phase = currentPhase(plan);
  return phase ? PHASE_LABELS[phase] : null;
}
