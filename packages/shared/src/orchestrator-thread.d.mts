import type { BoardColumn, OrchestratorMessage, OrchestratorTask } from "./orchestrator.mjs";

export const WORKING_FIRST: string;
export const WORKING_PLACING: string;
export function workingStatus(pending: Pick<OrchestratorMessage, "status"> | null | undefined, placing?: boolean): string;
export function leadStatus(line: string | null | undefined): string | null;
export function stepStatus(step: { kind?: string; title?: string; description?: string } | null | undefined): string | null;
export function threadTimeLabel(at: number, now?: number, locale?: string): string;
export type ThreadRow =
  | { type: "time"; key: string; label: string }
  | { type: "message"; key: string; message: OrchestratorMessage }
  | { type: "started"; key: string; messages: OrchestratorMessage[] }
  | { type: "call"; key: string; call: string; messages: OrchestratorMessage[] };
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
export type ColumnLook = { id: string; column: string; settled: boolean };
export function newlyDone(seen: ReadonlyMap<string, string>, items: readonly ColumnLook[]): { seen: Map<string, string>; done: string[] };
export function cheerLabel(cheers: readonly { title: string; merged: boolean }[]): string;
