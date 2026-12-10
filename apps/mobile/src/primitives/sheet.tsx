import React, { Children, Fragment, createContext, isValidElement, useContext, useMemo } from "react";
import { Stack } from "expo-router";
import { Text, View, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { lineHeight, space, type } from "../design-tokens";
import { useTheme } from "../theme";
import { useStyles } from "./styles";
import { RAIL_ACTIONS, RAIL_NAVIGATION, useScopedRail } from "../rail-store";
import { HeaderSlot, useHeaderSlot, type HeaderSlotStore } from "../header-slot";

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

/** Whether the enclosing screen is a route of its own whose native header the sheet's `SheetHeader` fills. A sheet drawn inside another screen, such as a side panel, has none. */
export const OwnHeader = createContext(false);

type SheetHeaderProps = {
  title?: string;
  subtitle?: string;
  subtitleEllipsis?: "tail" | "middle";
  center?: React.ReactNode;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
};

function useHeaderItems(leading: React.ReactNode, trailing: React.ReactNode) {
  const lead = railSplit(leading);
  const trail = railSplit(trailing);
  const leadOnRail = useScopedRail(lead.rail, RAIL_NAVIGATION);
  const trailOnRail = useScopedRail(trail.rail, RAIL_ACTIONS);
  return { shownLeading: leadOnRail ? lead.rest : items(leading), shownTrailing: trailOnRail ? trail.rest : items(trailing) };
}

type TitleProps = Pick<SheetHeaderProps, "title" | "subtitle" | "subtitleEllipsis">;

function useSheetTitle() {
  const { colors } = useTheme();
  const styles = useStyles();
  return ({ title, subtitle, subtitleEllipsis = "tail" }: TitleProps) => (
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
  );
}

function ToolbarSide({ placement, slot }: { placement: "left" | "right"; slot: HeaderSlotStore }) {
  const children = useMemo(
    () => (
      <Stack.Toolbar.View hidesSharedBackground>
        <HeaderSlot slot={slot} />
      </Stack.Toolbar.View>
    ),
    [slot],
  );
  return <Stack.Toolbar placement={placement}>{children}</Stack.Toolbar>;
}

const toolbarRow = (nodes: React.ReactNode[]) => (nodes.length ? <View style={{ flexDirection: "row", gap: 8 }}>{nodes}</View> : null);

type Shown = { shownLeading: React.ReactNode[]; shownTrailing: React.ReactNode[] };

function NativeSheetHeader({ title, subtitle, subtitleEllipsis, center, shownLeading, shownTrailing }: SheetHeaderProps & Shown) {
  const sheetTitle = useSheetTitle();
  const custom = center ?? (subtitle ? sheetTitle({ title, subtitle, subtitleEllipsis }) : null);
  const titleSlot = useHeaderSlot(custom);
  const leftSlot = useHeaderSlot(toolbarRow(shownLeading));
  const rightSlot = useHeaderSlot(toolbarRow(shownTrailing));
  const hasCustom = custom != null;
  const options = useMemo(
    () => ({ title: title ?? "", headerTitle: hasCustom ? () => <HeaderSlot slot={titleSlot} /> : undefined }),
    [title, hasCustom, titleSlot],
  );
  return (
    <>
      <Stack.Screen options={options} />
      {shownLeading.length > 0 && <ToolbarSide placement="left" slot={leftSlot} />}
      {shownTrailing.length > 0 && <ToolbarSide placement="right" slot={rightSlot} />}
    </>
  );
}

/** A sheet's title bar: the screen's native header when the sheet is a route of its own, else a row at the sheet's top. */
export function SheetHeader(props: SheetHeaderProps) {
  const { title, subtitle, subtitleEllipsis, center, leading, trailing, style } = props;
  const { shownLeading, shownTrailing } = useHeaderItems(leading, trailing);
  const sheetTitle = useSheetTitle();
  if (useContext(OwnHeader)) return <NativeSheetHeader {...props} shownLeading={shownLeading} shownTrailing={shownTrailing} />;
  const slot = Math.max(shownLeading.length, shownTrailing.length) > 1 ? 88 : 40;
  return (
    <View style={[{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: space.gutter, paddingTop: 16, paddingBottom: 8 }, style]}>
      <View style={{ minWidth: slot, flexDirection: "row", gap: 8, justifyContent: "flex-start" }}>{shownLeading}</View>
      {center ?? sheetTitle({ title, subtitle, subtitleEllipsis })}
      <View style={{ minWidth: slot, flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>{shownTrailing}</View>
    </View>
  );
}

export function SheetBody({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const bottom = useSheetBottomInset();
  return <View style={[{ paddingTop: space.xxl, paddingHorizontal: space.gutter, paddingBottom: bottom, gap: 12 }, style]}>{children}</View>;
}
