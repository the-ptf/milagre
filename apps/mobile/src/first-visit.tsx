import { useEffect, useMemo, useState, type ReactElement } from "react";
import { useIsFocused } from "expo-router";

/** Whether this screen has been in front at least once; false while it is only drawn under another one. */
export function useVisited() {
  const focused = useIsFocused();
  const [visited, setVisited] = useState(focused);
  if (focused && !visited) setVisited(true);
  return visited || focused;
}

const COVERED_ROW_MS = 50;
/**
 * The rows a list draws: all of them once it was visited. Under the Chat the launch opened, the first `most`, one at a
 * time, so the Chat stays smooth and Back still finds the list drawn.
 */
export function useCoveredRows<T>(rows: T[], visited: boolean, most: number): T[] {
  const [drawn, setDrawn] = useState(0);
  const adding = !visited && drawn < Math.min(rows.length, most);
  useEffect(() => {
    if (!adding) return;
    const timer = setTimeout(() => setDrawn(drawn + 1), COVERED_ROW_MS);
    return () => clearTimeout(timer);
  }, [adding, drawn]);
  return useMemo(() => (visited ? rows : rows.slice(0, drawn)), [rows, visited, drawn]);
}

/** iOS mounts every tab at launch and redraws the hidden ones; a tab wrapped in this is drawn from its first visit on, as on Android. */
export function FirstVisit({ children }: { children: ReactElement }) {
  return useVisited() ? children : null;
}
