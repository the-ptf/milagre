import { useSyncExternalStore } from "react";

const codes = new Map<string, string>();
const listeners = new Set<() => void>();

/** The code each computer (by relay host id) is holding this phone's first pairing under, while it waits for Allow. */
export const pairingApprovals = {
  set(hostId: string, code: string | null) {
    if ((codes.get(hostId) ?? null) === code) return;
    if (code === null) codes.delete(hostId);
    else codes.set(hostId, code);
    for (const listener of Array.from(listeners)) listener();
  },
  get: (hostId: string) => codes.get(hostId) ?? null,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

export function usePairingCode(hostId: string | null | undefined): string | null {
  return useSyncExternalStore(pairingApprovals.subscribe, () => (hostId ? pairingApprovals.get(hostId) : null));
}
