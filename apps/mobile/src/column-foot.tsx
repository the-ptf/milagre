import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { View } from "react-native";
import { useIsFocused } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HeaderActionAxis } from "./primitives/header-action-group";

type Entry = { owner: symbol; content: ReactNode };
let shown: Entry | null = null;
const listeners = new Set<() => void>();
function show(next: Entry | null) {
  shown = next;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** How far inside the side column's middle iOS centres its buttons, towards the screen. */
const COLUMN_INSET = 6;
const BUTTON = 44;

/**
 * The foot of the iPhone Duo's side column, where iOS stands the tab bar. A screen's toolbar items only stand at the
 * column's head and its bars cover the screen there, so the focused Chat's actions are drawn here, above the navigator.
 */
export function ColumnFootHost() {
  const entry = useSyncExternalStore(subscribe, () => shown);
  const { left, right, bottom } = useSafeAreaInsets();
  const side = right > 0 ? "right" : "left";
  const column = Math.max(left, right);
  if (!entry || !column) return null;
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", [side]: column / 2 + COLUMN_INSET - BUTTON / 2, bottom }}>
      <HeaderActionAxis value="column">{entry.content}</HeaderActionAxis>
    </View>
  );
}

/** Stands `content` at the side column's foot while this screen is focused. */
export function useColumnFoot(content: ReactNode) {
  const focused = useIsFocused();
  const [owner] = useState(() => Symbol("column foot"));
  useLayoutEffect(() => {
    if (!focused) return;
    show({ owner, content });
    return () => {
      if (shown?.owner === owner) show(null);
    };
  }, [focused, owner, content]);
}
