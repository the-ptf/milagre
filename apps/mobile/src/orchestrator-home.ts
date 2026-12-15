import type { BoardColumn } from "@milagre/shared/orchestrator";

const boards = new Map<string, BoardColumn>();
const listeners = new Set<() => void>();

export function subscribeAngeloView(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function rememberAngeloView(hostId: string | null, tab: BoardColumn | null) {
  if (!hostId || (boards.get(hostId) ?? null) === tab) return;
  if (tab) boards.set(hostId, tab);
  else boards.delete(hostId);
  for (const listener of listeners) listener();
}

export function lastAngeloBoard(hostId: string | null, boardHidden: boolean) {
  return hostId && !boardHidden ? boards.get(hostId) : undefined;
}

/** What the phone knows about one computer's Orchestrator: true or false once read, undefined before. */
export type OrchestratorReading = boolean | undefined;

/**
 * The computer whose Orchestrator the phone shows, whatever Chat is open. The first computer that reads as on becomes
 * the home and stays it; it moves only when the phone can no longer reach the home, or the home reads as off while the
 * open Chat's computer reads as on.
 */
export function chooseOrchestratorHome({
  saved,
  current,
  reachable,
  enabled,
}: {
  saved: string | null;
  current: string | null;
  reachable: (hostId: string) => boolean;
  enabled: (hostId: string) => OrchestratorReading;
}): string | null {
  const currentOn = current !== null && enabled(current) === true;
  if (saved === null) return currentOn ? current : null;
  if (saved === current) return saved;
  if (!reachable(saved)) return currentOn ? current : saved;
  return enabled(saved) === false && currentOn ? current : saved;
}

/**
 * The computer whose conversation Angelo shows right now: the home while the phone can reach it, else the open Chat's
 * computer. Notifications about a conversation compare against this, not the open Chat's computer.
 */
export function shownOrchestratorHost(saved: string | null, current: string | null, reachable: (hostId: string) => boolean): string | null {
  return saved !== null && (saved === current || reachable(saved)) ? saved : current;
}
