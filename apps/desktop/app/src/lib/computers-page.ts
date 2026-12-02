type Listener = (computer: string | null) => void;

const listeners = new Set<Listener>();

/** Opens Settings on a computer's page, or on All computers when `computer` is null. */
export function openComputersPage(computer: string | null) {
  for (const listener of listeners) listener(computer);
}

export function onComputersPage(listener: Listener) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
