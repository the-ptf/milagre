import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSplit } from "./split-context";
import { CARD_MARGIN, SIDEBAR_WIDTH, widthClass } from "./split-width";
import { useFrame } from "./safe-frame";
import { chrome, radius } from "./design-tokens";
import { useTheme } from "./theme";

const WIDTH = 420;
const ABOVE_COMPOSER = 120;

/** A sheet route presented as a popover on an iPad (transparentModal in app/_layout.tsx), as the computer's composer popovers. */
export const popoverPresentation = {
  presentation: "transparentModal",
  animation: "fade",
  headerShown: false,
  contentStyle: { backgroundColor: "transparent" },
} as const;

export const usePopover = () => widthClass(useFrame().width) !== "compact";

/**
 * On an iPad, a card closed by a tap outside it: floating above the Chat's composer, or centred over the Chat as the
 * computer's dialogs are. On a phone, the sheet's own screen. With a `height` the card is that tall at most; without one
 * it fits its content.
 */
export function PopoverFrame({
  height,
  center = false,
  end = false,
  onDismiss,
  children,
}: {
  height?: number;
  center?: boolean;
  /** Anchored to the composer's trailing edge, for a control on its right. */
  end?: boolean;
  onDismiss: () => void;
  children: ReactNode;
}) {
  const { colors } = useTheme();
  const frame = useFrame();
  const insets = useSafeAreaInsets();
  const { pinned } = useSplit();
  if (!usePopover()) return children;
  const sidebar = pinned ? SIDEBAR_WIDTH + CARD_MARGIN : 0;
  const left = frame.left + sidebar;
  const width = Math.min(WIDTH, frame.width - sidebar - 32);
  const bottom = Math.max(insets.bottom, CARD_MARGIN) + (center ? 0 : ABOVE_COMPOSER);
  const room = frame.height - bottom - insets.top - chrome.header - CARD_MARGIN;
  const edge = end ? { right: frame.right + 16 } : { left: left + 16 };
  const place = center ? { marginLeft: left + (frame.width - sidebar - width) / 2 } : { position: "absolute" as const, bottom, ...edge };
  return (
    <View style={[StyleSheet.absoluteFill, center && { justifyContent: "center" }]}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close" style={StyleSheet.absoluteFill} onPress={onDismiss} />
      <View
        accessibilityViewIsModal
        style={{
          ...place,
          width,
          ...(height ? { height: Math.min(height, room) } : { maxHeight: room }),
          borderRadius: radius.sheet,
          borderCurve: "continuous",
          overflow: "hidden",
          backgroundColor: colors.page,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.line,
          boxShadow: colors.shadowOverlay,
        }}
      >
        {children}
      </View>
    </View>
  );
}
