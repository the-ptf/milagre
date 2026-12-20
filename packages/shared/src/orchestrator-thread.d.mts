import type { BoardColumn, OrchestratorMessage, OrchestratorTask } from "./orchestrator.mjs";

export const WORKING_FIRST: string;
export const WORKING_DECIDING: string;
export const WORKING_PLACING: string;
export const WORKING_ROUTING: string;
export function startingStatus(task: Pick<OrchestratorTask, "state" | "step" | "computer"> | null | undefined): string | null;
export function workingStatus(
  pending: Pick<OrchestratorMessage, "status"> | null | undefined,
  placing?: Pick<OrchestratorTask, "state" | "step" | "computer"> | null,
): string;
export function agentOpening(
  task: Pick<OrchestratorTask, "state" | "provider"> | null | undefined,
  run: { text?: string; steps?: readonly { kind?: string; title?: string; description?: string }[] } | null | undefined,
  session?: { summary?: { lastOutcome?: string | null } | null } | null,
): string | null;
/** Where each question Angelo asks before starting sits in the thread: row key to the tasks whose question follows it. */
export function askedAfter(rows: readonly ThreadRow[], tasks: readonly Pick<OrchestratorTask, "id" | "state" | "question">[]): Map<string, string[]>;
export function lastStarted(messages: readonly Pick<OrchestratorMessage, "role" | "kind" | "taskId">[]): string | null;
export function workingLine(
  pending: Pick<OrchestratorMessage, "id" | "status" | "at" | "call"> | null | undefined,
  placing: Pick<OrchestratorTask, "state" | "step" | "computer" | "createdAt"> | null | undefined,
  opening?: { task: Pick<OrchestratorTask, "createdAt">; status: string | null } | null,
): { since: number; status: string; messageId?: string } | null;
export function leadStatus(line: string | null | undefined): string | null;
export function stepStatus(step: { kind?: string; title?: string; description?: string } | null | undefined): string | null;
export function threadTimeLabel(at: number, now?: number, locale?: string): string;
export type ThreadRow =
  | { type: "time"; key: string; label: string }
  | { type: "message"; key: string; message: OrchestratorMessage }
  | { type: "started"; key: string; messages: OrchestratorMessage[] }
  | { type: "call"; key: string; call: string; messages: OrchestratorMessage[] };
export function openChoice(messages: readonly OrchestratorMessage[]): string | null;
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
export declare const WARM_WHILE_TYPING_MS: number;
export function warmWhileTyping(warm: () => void, now?: () => number): (text: string | null | undefined) => void;
