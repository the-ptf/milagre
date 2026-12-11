import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ParsedSimulatorComment } from "@milagre/shared/simulator-comments";
import { SmartphoneIcon } from "./icon-data";
import { useTheme } from "./theme";
import { Icon } from "./icons";
import { lineHeight, radius, type } from "./design-tokens";

export function SimulatorCommentsCard({
  comments,
  renderCapture,
}: {
  comments: ParsedSimulatorComment[];
  renderCapture: (comment: ParsedSimulatorComment) => ReactNode;
}) {
  const { colors } = useTheme();
  const devices = [...new Set(comments.map((comment) => comment.device.name))];
  const runtime = devices.length === 1 ? comments[0]?.device.runtime : undefined;
  const label = `${comments.length === 1 ? "A comment" : `${comments.length} comments`} on ${devices.length === 1 ? devices[0] : `${devices.length} simulators`}`;
  return (
    <View
      accessibilityLabel={label}
      style={{
        minWidth: 240,
        borderRadius: radius.card,
        borderCurve: "continuous",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.line,
        backgroundColor: colors.surface,
        overflow: "hidden",
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 16, paddingVertical: 8 }}>
        <Icon icon={SmartphoneIcon} tone="ink2" size={12} />
        <Text numberOfLines={1} style={{ flex: 1, color: colors.ink2, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>
          {runtime ? `${label} · ${runtime}` : label}
        </Text>
      </View>
      {comments.map((comment) => (
        <View
          key={comment.id}
          style={{
            flexDirection: "row",
            gap: 12,
            paddingHorizontal: 16,
            paddingVertical: 12,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderColor: colors.line,
          }}
        >
          {renderCapture(comment)}
          <View style={{ flex: 1, gap: 2 }}>
            <Text selectable numberOfLines={8} style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline }}>
              {comment.text}
            </Text>
            <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1 }}>
              {comment.drawn ? "Area drawn" : "Tap"}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}
