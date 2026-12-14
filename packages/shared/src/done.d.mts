export interface DoneSettings {
  /** How long a Chat stays in the Done list before the host archives it; 0 is never. */
  retentionHours: number;
}

type DoneSession = { done_at?: number; archived?: boolean };

export const DONE_RETENTION_OPTIONS: readonly number[];
export const DONE_DEFAULTS: Readonly<DoneSettings>;
export function normalizeDoneSettings(value: unknown): DoneSettings;
export function retentionLabel(hours: number): string;
export function isDone(session: DoneSession | undefined | null): boolean;
export function doneFromReply(session: (DoneSession & { readOnlyReason?: string; queued?: readonly unknown[] }) | undefined | null): boolean;
export function doneDueAt(session: DoneSession, retentionHours: number): number | null;
export function doneDue(session: DoneSession, retentionHours: number, now?: number): boolean;
export function doneCountdown(session: DoneSession, retentionHours: number, now?: number): string | null;
export function openSubchatsBelow<S extends DoneSession & { id: number; parent?: number }>(sessions: Record<string, S>, id: number): S[];
export function subchatsDoneWith<S extends DoneSession & { id: number; parent?: number }>(sessions: Record<string, S>, id: number): S[];
export function familyDoneMark<K>(
  id: K,
  parentOf: (at: K) => K | undefined,
  markOf: (at: K) => number | null | undefined,
  doneAtOf: (at: K) => number | null | undefined,
): number | null | undefined;
