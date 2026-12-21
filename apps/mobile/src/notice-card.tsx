import type { ReactNode } from "react";
import { StyleSheet, Text, View, type ViewProps } from "react-native";
import { lineHeight, radius, type } from "./design-tokens";
import { Alert02Icon } from "./icon-data";
import { Icon } from "./icons";
import { useTheme } from "./theme";

/** A card in the Chat about something that stops it: what is wrong, and under it how to go on. */
export function NoticeCard({ title, detail, selectable, children, ...view }: ViewProps & { title: string; detail: ReactNode; selectable?: boolean }) {
  const { colors } = useTheme();
  return (
    <View
      {...view}
      style={{
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: radius.card,
        borderCurve: "continuous",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.line,
        backgroundColor: colors.surface,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
        <View style={{ paddingTop: 2 }}>
          <Icon icon={Alert02Icon} tone="orange" size={16} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text accessibilityRole="header" style={{ color: colors.ink, fontSize: type.subheadline, fontWeight: "600", lineHeight: lineHeight.subheadline }}>
            {title}
          </Text>
          <Text selectable={selectable} style={{ color: colors.ink2, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
            {detail}
          </Text>
        </View>
      </View>
      {children}
    </View>
  );
}
