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
export function startLabel(task: Pick<OrchestratorTask, "state" | "startAt"> | null | undefined, now?: number, verb?: string): string | null;
export function pendingMessage(messages: readonly OrchestratorMessage[]): OrchestratorMessage | null;
export type SectionState = Readonly<Partial<Record<BoardColumn, boolean>>>;
export const DONE_PREVIEW: number;
export function sectionOpen(saved: SectionState | null | undefined, column: BoardColumn): boolean;
export function parseSections(text: string | null | undefined): SectionState;
export type ColumnLook = { id: string; column: string; settled: boolean };
export function newlyDone(seen: ReadonlyMap<string, string>, items: readonly ColumnLook[]): { seen: Map<string, string>; done: string[] };
export function cheerLabel(cheers: readonly { title: string; merged: boolean }[]): string;
export function sentPrompts(messages: readonly OrchestratorMessage[], limit?: number): string[];
export function leadingSkill(text: string | null | undefined): string | null;
