import type { ReactNode } from "react";
import { View } from "react-native";
import { radius } from "./design-tokens";
import { useTheme } from "./theme";

export const SHEET_CORNER_ANDROID = 28;

/**
 * An Android form sheet: react-native-screens draws neither its header nor its grabber there, so the sheet's
 * `SheetHeader` fills its own top row and this draws the Material drag handle above it.
 */
export function AndroidSheetFrame({ grabber, fit, children }: { grabber: boolean; fit: boolean; children: ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ flex: fit ? undefined : 1 }}>
      {grabber && (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ alignItems: "center", paddingTop: 16, paddingBottom: 4 }}>
          <View style={{ width: 32, height: 4, borderRadius: radius.full, backgroundColor: colors.lineStrong }} />
        </View>
      )}
      <View style={{ flex: fit ? undefined : 1 }}>{children}</View>
    </View>
  );
}
