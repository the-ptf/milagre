let pending = false;
const listeners = new Set<() => void>();

export function requestAngeloSettings() {
  pending = true;
  for (const listener of listeners) listener();
}

export function takeAngeloSettingsRequest(): boolean {
  const was = pending;
  pending = false;
  return was;
}

export function onAngeloSettingsRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
