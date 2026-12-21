import React from "react";
import { Keyboard, Platform, Pressable, StyleSheet, View, type Insets, type StyleProp, type ViewStyle } from "react-native";
import { HStack as IOSHStack, Host as IOSHost, Image as IOSImage, Menu as IOSMenu, Rectangle, Section as IOSSection, Text as IOSText } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  contentShape,
  disabled as nativeDisabled,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  menuOrder,
  padding,
  tint,
  shapes,
  rotationEffect,
  opacity,
  resizable,
} from "@expo/ui/swift-ui/modifiers";
import { useTheme } from "../theme";
import { showChoiceSheet } from "../choice-store";
import { useRenderValues } from "../render-values";
import { tap } from "./tap";
import { pressStyle } from "./press-style";
import type { MenuSection, NativeMenuTrigger } from "./menu";
import { NativeMenuSection } from "./native-menu-section";
import { ComposeMenu } from "./compose-menu";
import { nativePickerIcons } from "../native-picker-icons.gen";

const edges = (slop: number | Insets = 0) =>
  typeof slop === "number" ? { top: slop, bottom: slop, left: slop, right: slop } : { top: 0, bottom: 0, left: 0, right: 0, ...slop };

/** The menu's rows, drawn again only when a row changes: a list redraws with dozens of closed menus on screen. */
function NativeMenuBody({ title, sections, onSelect }: { title?: string; sections: MenuSection[]; onSelect: (id: string) => void }) {
  const rows = useRenderValues(sections);
  const latest = React.useRef(onSelect);
  React.useLayoutEffect(() => {
    latest.current = onSelect;
  });
  return React.useMemo(() => {
    const select = (id: string) => {
      tap();
      setTimeout(() => latest.current(id), 250);
    };
    const body = rows.map((section, index) => <NativeMenuSection key={index} section={section} onSelect={select} />);
    return title ? <IOSSection title={title}>{body}</IOSSection> : <>{body}</>;
  }, [rows, title]);
}

/**
 * A native pull-down menu on its trigger. With `onPress`, a tap runs it and a long press opens the menu (a Chat row);
 * without it, a tap opens the menu (the header switchers, a row's ⋯ button). `hitSlop` grows the touch area past the
 * trigger without moving it (`hitSlopFor(size)` for a small one): the menu's own target is padded by it and pulled back
 * by negative margins, which take the place of any margins in `style`.
 */
export function PullDown({
  title,
  sections,
  onSelect,
  children,
  label,
  onPress,
  style,
  nativeTrigger,
  searchable,
  fill = false,
  hitSlop,
}: {
  title?: string;
  sections: MenuSection[] | (() => MenuSection[]);
  onSelect: (id: string) => void;
  children: React.ReactNode;
  label: string;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  nativeTrigger?: NativeMenuTrigger;
  searchable?: { placeholder: string; emptyLabel: string };
  fill?: boolean;
  hitSlop?: number | Insets;
}) {
  const { colors, scheme } = useTheme();
  const slop = edges(hitSlop);
  const pullBack = hitSlop ? { marginTop: -slop.top, marginBottom: -slop.bottom, marginLeft: -slop.left, marginRight: -slop.right } : null;
  const padOut = hitSlop ? { paddingTop: slop.top, paddingBottom: slop.bottom, paddingLeft: slop.left, paddingRight: slop.right } : null;
  if (searchable)
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}${nativeTrigger?.title ? `: ${nativeTrigger.title}` : ""}`}
        accessibilityState={{ disabled: !!nativeTrigger?.disabled }}
        disabled={nativeTrigger?.disabled}
        hitSlop={hitSlop}
        style={({ pressed }) => [style, pressStyle({ pressed })]}
        onPress={() => {
          Keyboard.dismiss();
          tap();
          const choices = typeof sections === "function" ? sections() : sections;
          showChoiceSheet({ title: title || choices[0]?.title || label, ...searchable, items: choices.flatMap((section) => section.items), onSelect });
        }}
      >
        {children}
      </Pressable>
    );
  if (Platform.OS === "ios" && nativeTrigger && !nativeTrigger.icon && !onPress) {
    // Composer menus use only SwiftUI views. No React child is handed to SwiftUI, avoiding the Fabric reparenting crash.
    const body = <NativeMenuBody title={title} sections={typeof sections === "function" ? sections() : sections} onSelect={onSelect} />;
    // The slop pads the SwiftUI view (all of it tappable); the wrapper's negative margins keep its place in the row.
    const grow = padding({ top: slop.top, bottom: slop.bottom, leading: slop.left, trailing: slop.right });
    const trigger = nativeTrigger.title ? (
      <IOSHStack
        spacing={6}
        modifiers={[
          padding({ horizontal: 12, vertical: 6 }),
          frame({
            minWidth: 0,
            maxWidth: nativeTrigger.maxWidth ?? 260,
            minHeight: Math.max(nativeTrigger.minHeight ?? 0, 44 - slop.top - slop.bottom),
            alignment: "leading",
          }),
          contentShape(shapes.rectangle()),
          grow,
          contentShape(shapes.rectangle()),
        ]}
      >
        {nativeTrigger.showIcon !== false ? <IOSImage systemName={nativeTrigger.systemImage as never} size={12} color={colors.ink2} /> : null}
        <IOSText modifiers={[font({ textStyle: "footnote", weight: "medium" }), foregroundStyle(colors.ink2), lineLimit(1)]}>{nativeTrigger.title}</IOSText>
        <IOSImage systemName="chevron.up.chevron.down" size={12} color={colors.ink3} />
      </IOSHStack>
    ) : nativeTrigger.image ? (
      <IOSImage
        uiImage={nativePickerIcons[nativeTrigger.image][scheme]}
        modifiers={[
          resizable(),
          frame({ width: nativeTrigger.iconSize ?? 20, height: nativeTrigger.iconSize ?? 20 }),
          frame({ width: 44 - slop.left - slop.right, height: 44 - slop.top - slop.bottom }),
          grow,
          contentShape(shapes.rectangle()),
        ]}
      />
    ) : (
      <IOSImage
        systemName={nativeTrigger.systemImage as never}
        size={nativeTrigger.iconSize ?? 20}
        color={colors.ink2}
        modifiers={[
          ...(nativeTrigger.rotation ? [rotationEffect(nativeTrigger.rotation)] : []),
          frame({ width: 44 - slop.left - slop.right, height: 44 - slop.top - slop.bottom }),
          grow,
          contentShape(shapes.rectangle()),
        ]}
      />
    );
    return (
      <View style={[style, pullBack]} onTouchStart={() => Keyboard.dismiss()}>
        <IOSHost matchContents seedColor={nativeTrigger.menuTint ?? colors.ink2} testID={label} ignoreSafeArea="all">
          <IOSMenu
            label={trigger}
            modifiers={[accessibilityLabel(label), menuOrder("fixed"), tint(nativeTrigger.menuTint ?? colors.ink2), nativeDisabled(!!nativeTrigger.disabled)]}
          >
            {body}
          </IOSMenu>
        </IOSHost>
      </View>
    );
  }
  if (Platform.OS === "ios") {
    // A SwiftUI menu laid over the trigger, its label an invisible shape. Hosting the React trigger inside the menu
    // (RNHostView) crashed Fabric when SwiftUI re-attached a view React had already recycled (TestFlight build 9,
    // -[RCTViewComponentView unmountChildComponentView:index:]); here no React view ever lives inside SwiftUI.
    // A tap menu keeps the order it is given (desktop's order), instead of iOS reversing it when it opens upward.
    const body = <NativeMenuBody title={title} sections={typeof sections === "function" ? sections() : sections} onSelect={onSelect} />;
    // The system draws menus below the keyboard, so a touch on the trigger lowers it first.
    return (
      <View style={style} onTouchStart={() => Keyboard.dismiss()}>
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.shrink}>
          {children}
        </View>
        <IOSHost
          style={hitSlop ? { position: "absolute", top: -slop.top, bottom: -slop.bottom, left: -slop.left, right: -slop.right } : StyleSheet.absoluteFill}
          testID={label}
          ignoreSafeArea="all"
        >
          <IOSMenu
            label={
              <Rectangle
                modifiers={[
                  // oxlint-disable-next-line milagre-design/no-raw-color -- hit-test hack: SwiftUI drops taps on a fully transparent fill, so the label is painted at 1/255 alpha
                  foregroundStyle("#00000001"),
                  ...(nativeTrigger?.icon ? [opacity(0.001)] : []),
                  contentShape(shapes.rectangle()),
                  accessibilityLabel(`${label}${nativeTrigger?.title ? `: ${nativeTrigger.title}` : ""}`),
                ]}
              />
            }
            onPrimaryAction={onPress}
            modifiers={[menuOrder("fixed"), nativeDisabled(!!nativeTrigger?.disabled)]}
          >
            {body}
          </IOSMenu>
        </IOSHost>
      </View>
    );
  }
  // The system draws menus below the keyboard, so a touch on the trigger lowers it first.
  const box = [fill ? { flex: 1 } : styles.shrink, padOut];
  const trigger = (cap: ViewStyle | null) =>
    onPress ? (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        onTouchStart={() => Keyboard.dismiss()}
        style={({ pressed }) => [box, cap, pressStyle({ pressed })]}
      >
        {children}
      </Pressable>
    ) : (
      <View accessible accessibilityRole="button" accessibilityLabel={label} onTouchStart={() => Keyboard.dismiss()} style={[box, cap]}>
        {children}
      </View>
    );
  return (
    <AndroidMenu
      sections={sections}
      shouldOpenOnLongPress={!!onPress}
      onSelect={onSelect}
      style={[style, pullBack]}
      label={label}
      fill={fill}
      trigger={trigger}
    />
  );
}

/**
 * Android's menu hosts its trigger in Compose, which measures it at the content's own width: a long Chat title ran past its
 * row and under the row's ⋯. The box `style` gives is measured here and caps the trigger instead; a `fill` trigger takes its
 * height too, or a menu laid over a whole row collapses to nothing and the row stops answering taps. Sections share one card.
 */
function AndroidMenu({
  sections,
  shouldOpenOnLongPress,
  onSelect,
  style,
  label,
  fill,
  trigger,
}: {
  sections: MenuSection[] | (() => MenuSection[]);
  shouldOpenOnLongPress: boolean;
  onSelect: (id: string) => void;
  style: StyleProp<ViewStyle>;
  label: string;
  fill: boolean;
  trigger: (cap: ViewStyle | null) => React.ReactNode;
}) {
  const [size, setSize] = React.useState<{ width: number; height: number } | null>(null);
  const [open, setOpen] = React.useState(false);
  const items = React.useMemo(
    () => (typeof sections === "function" ? (open ? sections() : []) : sections).flatMap((section) => section.items),
    [sections, open],
  );
  return (
    <View
      style={style}
      onLayout={({ nativeEvent }) => {
        const width = Math.ceil(nativeEvent.layout.width);
        const height = Math.ceil(nativeEvent.layout.height);
        setSize((previous) => (previous?.width === width && previous.height === height ? previous : { width, height }));
      }}
    >
      <ComposeMenu
        items={items}
        shouldOpenOnLongPress={shouldOpenOnLongPress}
        onOpen={() => setOpen(true)}
        onClose={() => setOpen(false)}
        onSelect={(id) => {
          tap();
          onSelect(id);
        }}
        testID={label}
      >
        {trigger(size === null ? null : fill ? size : { width: size.width })}
      </ComposeMenu>
    </View>
  );
}

const styles = StyleSheet.create({ shrink: { flexShrink: 1 } });
