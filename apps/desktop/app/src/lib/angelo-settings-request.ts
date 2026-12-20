import type { AngeloSettingsPlace } from "../components/settings/OrchestratorSettings";

/** Church's own rows, or a place in Angelo's settings, which open inside Church. */
export type ChurchPlace = "church" | AngeloSettingsPlace;

let pending: ChurchPlace | null = null;
const listeners = new Set<() => void>();

export function requestAngeloSettings(place: ChurchPlace = "main") {
  pending = place;
  for (const listener of listeners) listener();
}

export function takeAngeloSettingsRequest(): ChurchPlace | null {
  const was = pending;
  pending = null;
  return was;
}

export function onAngeloSettingsRequest(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
