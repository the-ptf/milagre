import type { BoardColumn, OrchestratorMessage, OrchestratorTask } from "./orchestrator.mjs";

export const WORKING_STEPS: readonly string[];
export function threadTimeLabel(at: number, now?: number, locale?: string): string;
export type ThreadRow = { type: "time"; key: string; label: string } | { type: "message"; key: string; message: OrchestratorMessage };
export function threadRows(messages: readonly OrchestratorMessage[], now?: number, locale?: string): ThreadRow[];
export function startCountdown(task: Pick<OrchestratorTask, "state" | "startAt"> | null | undefined, now?: number): number | null;
export function pendingMessage(messages: readonly OrchestratorMessage[]): OrchestratorMessage | null;
export interface StatsCard {
  createdAt: number;
  doneAt: number | null;
  column: BoardColumn;
  /** The other computer it runs on; null on this one. */
  computer: string | null;
}
export interface OrchestratorStats {
  started: { today: number; series: number[] };
  done: { today: number; series: number[] };
  review: number;
  needs: number;
  computers: { name: string | null; count: number; share: number }[];
}
export function orchestratorStats(cards: readonly StatsCard[], now?: number, days?: number): OrchestratorStats;
