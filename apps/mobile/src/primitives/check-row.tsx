import React from "react";
import { Pressable, Text, View } from "react-native";
import { Tick02Icon } from "../icon-data";
import { Icon } from "../icons";
import { useTheme } from "../theme";
import { useStyles } from "./styles";
import { tap } from "./tap";
import { useHover } from "./hover";
import { pressStyle } from "./press-style";
import { CheckboxBox } from "./checkbox";
import { rowHover, rowMetrics } from "./row-metrics";

export function CheckRow({
  title,
  subtitle,
  checked,
  onPress,
  kind = "radio",
  disabled = false,
  compact = false,
  leading,
  accessory,
  trailing,
  trailingAction,
  titleLines = 2,
  subtitleLines,
  destructive = false,
}: {
  title: string;
  subtitle?: string;
  checked: boolean;
  onPress: () => void;
  kind?: "radio" | "checkbox";
  disabled?: boolean;
  compact?: boolean;
  leading?: React.ReactNode;
  accessory?: React.ReactNode;
  trailing?: React.ReactNode;
  trailingAction?: React.ReactNode;
  titleLines?: number;
  subtitleLines?: number;
  destructive?: boolean;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  const { hovered, ...pointer } = useHover();
  const metrics = rowMetrics({ compact, subtitle: !!subtitle });
  const titleText = (
    <Text numberOfLines={titleLines} style={[{ color: destructive ? colors.redInk : colors.ink, flexShrink: 1 }, metrics.title]}>
      {title}
    </Text>
  );
  const tick = kind === "radio" && checked && <Icon icon={Tick02Icon} tone="ink" size={18} />;
  const choice = (
    <Pressable
      {...pointer}
      accessibilityRole={kind}
      accessibilityLabel={subtitle ? `${title}. ${subtitle}` : title}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => [
        metrics.box,
        trailingAction ? { flex: 1 } : undefined,
        hovered && !disabled && rowHover(colors.hover),
        pressStyle({ pressed, disabled, kind: "row" }),
      ]}
    >
      {kind === "checkbox" && <CheckboxBox checked={checked} />}
      {leading}
      <View style={{ flex: 1, gap: 4 }}>
        {accessory ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {titleText}
            {accessory}
          </View>
        ) : (
          titleText
        )}
        {subtitle ? (
          <Text style={styles.caption} numberOfLines={subtitleLines} ellipsizeMode={subtitleLines === 1 ? "middle" : "tail"}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing}
      {!trailingAction && tick}
    </Pressable>
  );
  if (!trailingAction) return choice;
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      {choice}
      {trailingAction}
      {tick}
    </View>
  );
}
