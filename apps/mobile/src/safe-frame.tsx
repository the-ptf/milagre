import { useMemo, type ReactNode } from "react";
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

/** Keeps the screens and panels inside the frame, and `rail` in the column on its right. Sheets and full-screen pages are presented over the whole window. */
export function FrameShell({ rail, children }: { rail: ReactNode; children: ReactNode }) {
  const { colors } = useTheme();
  const { left, right } = useFrame();
  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
      <View style={{ position: "absolute", top: 0, bottom: 0, left, right }}>{children}</View>
      {right > 0 && <View style={{ position: "absolute", top: 0, bottom: 0, right: 0, width: right }}>{rail}</View>}
    </View>
  );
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
