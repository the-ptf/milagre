import { useIsFocused } from "expo-router";
import { useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { HeaderActionAxis } from "./primitives/header-action-group";
import { useFrame } from "./safe-frame";
import { usePanelScreen } from "./side-panels";

/** The narrowest side safe area that holds a button: the iPhone Duo's sensor column. */
const RAIL_MIN_WIDTH = 44;
/** Where the rail's buttons start, below the status items in the column: under the camera on the cover, without it unfolded. */
const RAIL_TOP = { cover: 164, unfolded: 112 };

type Entry = { node: ReactNode };
let entries: Entry[] = [];
const listeners = new Set<() => void>();
const shown = () => entries.at(-1)?.node ?? null;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function publish(next: Entry[]) {
  entries = next;
  for (const listener of listeners) listener();
}

/** Whether the window has a side rail: a safe-area column beside the screens wide enough for buttons. */
export function useHasRail() {
  return useFrame().right >= RAIL_MIN_WIDTH;
}

/** Whether a screen's actions sit on the rail, so its header keeps no room for them. */
export function useRailTaken() {
  return useSyncExternalStore(subscribe, shown) !== null;
}

/** Puts `node` on the rail while its screen is focused; returns whether the window has a rail. */
export function useRailItems(node: ReactNode) {
  const rail = useHasRail();
  const on = useIsFocused() && rail;
  useLayoutEffect(() => {
    if (!on) return;
    const entry = { node };
    publish([...entries, entry]);
    return () => publish(entries.filter((each) => each !== entry));
  }, [on, node]);
  return rail;
}

/** The focused screen's actions, down the side rail; hidden while a side panel covers the screen. */
export function SideRail() {
  const window = useWindowDimensions();
  const node = useSyncExternalStore(subscribe, shown);
  const { open } = usePanelScreen();
  if (!node || open) return null;
  return (
    <View style={{ marginTop: window.height > window.width ? RAIL_TOP.cover : RAIL_TOP.unfolded, alignItems: "center" }}>
      <HeaderActionAxis value="column">{node}</HeaderActionAxis>
    </View>
  );
}
