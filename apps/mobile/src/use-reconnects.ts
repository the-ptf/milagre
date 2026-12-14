import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

/**
 * How many times the connection was confirmed again after an error or a trip to the background. The Chat on screen,
 * its Designs and pages read again on each, so a read that failed while the connection was down doesn't stay failed.
 */
export function useReconnects(error: string) {
  const [reconnects, setReconnects] = useState(0);
  const lost = useRef(false);
  const retries = useRef(new Set<() => void>());
  useEffect(() => {
    if (error) lost.current = true;
  }, [error]);
  useEffect(() => {
    const watch = AppState.addEventListener("change", (state) => {
      if (state === "background") lost.current = true;
    });
    return () => watch.remove();
  }, []);
  const [actions] = useState(() => ({
    confirmed() {
      if (!lost.current) return;
      lost.current = false;
      setReconnects((count) => count + 1);
    },
    openFailed() {
      for (const retry of retries.current) retry();
    },
    watchRetry(listener: () => void) {
      retries.current.add(listener);
      return () => void retries.current.delete(listener);
    },
  }));
  return { reconnects, ...actions };
}
