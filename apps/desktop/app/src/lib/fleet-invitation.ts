import { parseFleetInvite } from "@milagre/shared/fleet";

let pending: string | null = null;
const listeners = new Set<(link: string) => void>();
export function openFleetInvitation(link: string) {
  parseFleetInvite(link);
  pending = link;
  for (const listener of listeners) listener(link);
  if (listeners.size) pending = null;
}
export function onFleetInvitation(listener: (link: string) => void) {
  listeners.add(listener);
  if (pending) {
    listener(pending);
    pending = null;
  }
  return () => {
    listeners.delete(listener);
  };
}
