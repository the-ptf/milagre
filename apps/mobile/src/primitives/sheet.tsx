import React, { Children, Fragment, isValidElement } from "react";
import { Text, View, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { lineHeight, space, type } from "../design-tokens";
import { useTheme } from "../theme";
import { useStyles } from "./styles";
import { RAIL_ACTIONS, RAIL_NAVIGATION, useScopedRail } from "../rail-store";

export function useSheetBottomInset() {
  return Math.max(useSafeAreaInsets().bottom, space.xl);
}

const items = (slot: React.ReactNode): React.ReactNode[] =>
  isValidElement<{ children?: React.ReactNode }>(slot) && slot.type === Fragment ? Children.toArray(slot.props.children) : Children.toArray(slot);

const iconButton = (node: React.ReactNode) =>
  isValidElement<{ icon?: unknown; title?: unknown; children?: unknown }>(node) && !!node.props.icon && node.props.title == null && node.props.children == null;

const iconMenu = (node: React.ReactNode) =>
  isValidElement<{ sections?: unknown; children?: React.ReactNode }>(node) &&
  node.props.sections != null &&
  Children.count(node.props.children) === 1 &&
  iconButton(Children.toArray(node.props.children)[0]);

const iconOnly = (node: React.ReactNode) => iconButton(node) || iconMenu(node);

function railSplit(slot: React.ReactNode) {
  const all = items(slot);
  const rail = all.filter(iconOnly);
  return { rail: rail.length ? rail : null, rest: all.filter((node) => !iconOnly(node)) };
}

export function SheetHeader({
  title,
  subtitle,
  subtitleEllipsis = "tail",
  center,
  leading,
  trailing,
  style,
}: {
  title?: string;
  subtitle?: string;
  subtitleEllipsis?: "tail" | "middle";
  center?: React.ReactNode;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  const lead = railSplit(leading);
  const trail = railSplit(trailing);
  const leadOnRail = useScopedRail(lead.rail, RAIL_NAVIGATION);
  const trailOnRail = useScopedRail(trail.rail, RAIL_ACTIONS);
  const shownLeading = leadOnRail ? lead.rest : items(leading);
  const shownTrailing = trailOnRail ? trail.rest : items(trailing);
  const slot = Math.max(shownLeading.length, shownTrailing.length) > 1 ? 88 : 40;
  return (
    <View style={[{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: space.gutter, paddingTop: 16, paddingBottom: 8 }, style]}>
      <View style={{ minWidth: slot, flexDirection: "row", gap: 8, justifyContent: "flex-start" }}>{shownLeading}</View>
      {center ?? (
        <View accessible accessibilityRole="header" accessibilityLabel={[title, subtitle].filter(Boolean).join(", ")} style={{ flex: 1, gap: 2 }}>
          <Text numberOfLines={1} style={[styles.sheetTitle, { textAlign: "center" }]}>
            {title}
          </Text>
          {subtitle ? (
            <Text
              numberOfLines={1}
              ellipsizeMode={subtitleEllipsis}
              style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: lineHeight.caption1, textAlign: "center" }}
            >
              {subtitle}
            </Text>
          ) : null}
        </View>
      )}
      <View style={{ minWidth: slot, flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>{shownTrailing}</View>
    </View>
  );
}

export function SheetBody({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const bottom = useSheetBottomInset();
  return <View style={[{ paddingTop: space.xxl, paddingHorizontal: space.gutter, paddingBottom: bottom, gap: 12 }, style]}>{children}</View>;
}
