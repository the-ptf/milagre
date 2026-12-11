import { createContext, useContext, useMemo, type ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { SafeAreaView, useSafeAreaInsets, type Edge } from "react-native-safe-area-context";
import { useTheme } from "./theme";

const SIDES: Edge[] = ["left", "right"];

export type Frame = { width: number; height: number; left: number; right: number };

/**
 * The window less the safe area at its sides, where a landscape iPhone keeps its camera and the iPhone Duo its sensor
 * column: the room the app's screens and panels lay out in. `left` and `right` are those insets.
 */
export function useFrame(): Frame {
  const window = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  return useMemo(() => ({ width: window.width - left - right, height: window.height, left, right }), [window.width, window.height, left, right]);
}

/** The window's screens. They span the whole window, so the system's bars stand in a side column (the iPhone Duo's sensor column) as they do in its own apps. */
export function FrameShell({ children }: { children: ReactNode }) {
  const { colors } = useTheme();
  const { left, right } = useSafeAreaInsets();
  const sides = useMemo(() => ({ left, right }), [left, right]);
  return (
    <WindowSides.Provider value={sides}>
      <View style={{ flex: 1, backgroundColor: colors.page }}>{children}</View>
    </WindowSides.Provider>
  );
}

/**
 * The window's side insets. A native tab measures its own, and a tab opened for the first time reads 0 until it joins
 * the window, which drew its first frame under the iPhone Duo's sensor column; the tab spans the window, so its sides
 * are the window's.
 */
const WindowSides = createContext<{ left: number; right: number } | null>(null);

/** A screen's own content, kept out of the side safe area its native bars stand in. */
export function SideInsets({ children }: { children: ReactNode }) {
  const own = useSafeAreaInsets();
  const { left, right } = useContext(WindowSides) ?? own;
  return <View style={{ flex: 1, paddingLeft: left, paddingRight: right }}>{children}</View>;
}

/**
 * Keeps a native sheet's content out of the side safe area it lies over: all of it on a narrow window, such as the
 * iPhone Duo's cover, none of it where the sheet stands beside the sensor column. The sheet measures its own insets.
 */
export function SheetSides({ sheet, fit, children }: { sheet: boolean; fit: boolean; children: ReactNode }) {
  if (!sheet) return children;
  return (
    <SafeAreaView edges={SIDES} style={fit ? undefined : { flex: 1 }}>
      {children}
    </SafeAreaView>
  );
}
