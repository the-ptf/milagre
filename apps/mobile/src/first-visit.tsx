import { useState, type ReactElement } from "react";
import { useIsFocused } from "expo-router";

/** iOS mounts every tab at launch and redraws the hidden ones; a tab wrapped in this is drawn from its first visit on, as on Android. */
export function FirstVisit({ children }: { children: ReactElement }) {
  const focused = useIsFocused();
  const [visited, setVisited] = useState(focused);
  if (focused && !visited) setVisited(true);
  return visited || focused ? children : null;
}
