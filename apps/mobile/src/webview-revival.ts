import { useCallback, useState } from "react";

const LIMIT = 3;
const WINDOW_MS = 60_000;

/** The recent restarts with this one added, or null once the page keeps dying: iOS reclaims a WebView's process while
 * the app is away, which is worth one more start, but a page that crashes on its own would loop. */
export function nextRevival(recent: readonly number[], at: number): number[] | null {
  const kept = recent.filter((time) => at - time < WINDOW_MS);
  return kept.length >= LIMIT ? null : [...kept, at];
}

export function useWebViewRevival(now: () => number = Date.now) {
  const [state, setState] = useState<{ key: number; recent: number[]; failed: boolean }>({ key: 0, recent: [], failed: false });
  const gone = useCallback(
    () =>
      setState((current) => {
        const recent = nextRevival(current.recent, now());
        return recent ? { key: current.key + 1, recent, failed: false } : { ...current, failed: true };
      }),
    [now],
  );
  return { key: state.key, failed: state.failed, gone };
}
