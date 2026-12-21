import React from "react";
import { Text, View } from "react-native";
import { lineHeight, radius, space, type } from "../design-tokens";
import { Icon, type IconData, type Tone } from "../icons";
import { useTheme } from "../theme";
import { PillButton } from "./pill-button";
import { DISABLED_OPACITY } from "./press-style";

const PREVIEW = [
  { opacity: 1, title: 190, meta: 120 },
  { opacity: DISABLED_OPACITY.row, title: 150, meta: 96 },
  { opacity: DISABLED_OPACITY.control, title: 170, meta: 110 },
];

/** Faded rows that hint at what the list will hold; the first row's icon and dot take `tone`. */
function PreviewRows({ icons, tone }: { icons: IconData[]; tone: Tone }) {
  const { colors } = useTheme();
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ alignSelf: "stretch", gap: space.md, marginBottom: space.xxl }}>
      {PREVIEW.map(({ opacity, title, meta }, index) => {
        const icon = icons[index] ?? icons[0];
        if (!icon) return null;
        const lead = index === 0 ? tone : "ink4";
        return (
          <View
            key={title}
            style={{
              opacity,
              flexDirection: "row",
              alignItems: "center",
              gap: space.lg,
              padding: space.xl,
              borderRadius: radius.card,
              backgroundColor: colors.surface,
            }}
          >
            <Icon icon={icon} tone={lead} size={20} />
            <View style={{ flex: 1, gap: space.md }}>
              <View style={{ width: title, maxWidth: "100%", height: 10, borderRadius: radius.full, backgroundColor: colors.field }} />
              <View style={{ width: meta, maxWidth: "100%", height: 8, borderRadius: radius.full, backgroundColor: colors.field }} />
            </View>
            <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors[index === 0 ? "green" : "ink4"] }} />
          </View>
        );
      })}
    </View>
  );
}

export function EmptyState({
  icon,
  illustration,
  title,
  children,
  action,
  preview,
}: {
  icon?: IconData;
  illustration?: React.ReactNode;
  title: string;
  children?: React.ReactNode;
  action?: { title: string; onPress: () => void; icon?: IconData; variant?: "primary" | "secondary" };
  preview?: { icons: IconData[]; tone: Tone };
}) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: "center", paddingVertical: 40, paddingHorizontal: 24, gap: 4 }}>
      {illustration}
      {preview ? <PreviewRows {...preview} /> : icon ? <Icon icon={icon} tone="ink4" size={24} /> : null}
      <Text
        style={{
          color: colors.ink,
          fontSize: preview ? type.title3 : type.body,
          lineHeight: preview ? lineHeight.title3 : lineHeight.body,
          fontWeight: "600",
          textAlign: "center",
        }}
      >
        {title}
      </Text>
      {typeof children === "string" ? (
        <Text style={{ color: colors.ink3, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, textAlign: "center", maxWidth: 320 }}>
          {children}
        </Text>
      ) : (
        children
      )}
      {action ? (
        <PillButton
          title={action.title}
          icon={action.icon}
          onPress={action.onPress}
          variant={action.variant ?? "secondary"}
          size={preview ? undefined : "small"}
          style={{ marginTop: preview ? space.xl : 4 }}
        />
      ) : null}
    </View>
  );
}
