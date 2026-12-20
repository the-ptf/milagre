import type { Reach } from "./all-computers-store";

/** What a restored Chat shows until its computer answers: not a failure, and not offline. */
export const RECONNECTING = "Reconnecting to your computer…";

export function connectionError(error: string, computer: Reach | undefined) {
  return error === RECONNECTING && computer === "online" ? "" : error;
}

/**
 * `offline` keeps sends queued. Until the computer answers a restored Chat it is only being checked, so the strip says
 * nothing and the tray says "connecting…" instead of offline; once a read fails or the computer is known to be offline,
 * both say offline.
 */
export function chatConnection(sessionError: string, computer: Reach | undefined) {
  const error = connectionError(sessionError, computer);
  const offline = !!error || computer === "offline";
  const checking = error === RECONNECTING && computer !== "offline";
  return { offline, offlineShown: offline && !checking, trayOffline: checking ? ("checking" as const) : offline };
}
