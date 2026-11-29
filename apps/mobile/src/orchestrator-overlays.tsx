import { useEffect } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, { FadeInDown, FadeOutDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { lineHeight, radius, space, type } from "./design-tokens";
import { Mascot } from "./mascot";
import { useTheme } from "./theme";
import { pressStyle } from "./ui";

const TOAST_MS = 5000;

function ToastAction({ label, onPress }: { label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        { minHeight: 44, minWidth: 44, paddingHorizontal: space.md, alignItems: "center", justifyContent: "center" },
        pressStyle({ pressed }),
      ]}
    >
      <Text style={{ color: colors.onInk, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

/** What the Orchestrator did with a task ("Started in <Project>"), with Undo and Open, over the bottom of the page for a few seconds. */
export function StartedToast({
  text,
  color,
  bottom,
  onUndo,
  onOpen,
  onHide,
}: {
  text: string;
  color: string;
  bottom?: number;
  onUndo: () => void;
  onOpen: () => void;
  onHide: () => void;
}) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    const timer = setTimeout(onHide, TOAST_MS);
    return () => clearTimeout(timer);
  }, [onHide]);
  return (
    <Animated.View
      entering={FadeInDown}
      exiting={FadeOutDown}
      pointerEvents="box-none"
      style={{
        position: "absolute",
        left: space.gutter,
        right: space.gutter,
        bottom: bottom ?? Math.max(insets.bottom + space.lg, space.xxl),
        alignItems: "center",
      }}
    >
      <View
        accessibilityLiveRegion="polite"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: space.md,
          alignSelf: "stretch",
          maxWidth: 420,
          minHeight: 52,
          paddingLeft: space.lg,
          paddingRight: space.xs,
          borderRadius: radius.card,
          borderCurve: "continuous",
          backgroundColor: colors.ink,
          boxShadow: colors.shadowRaised,
        }}
      >
        <Mascot size={24} color={color} mood="happy" />
        <Text numberOfLines={1} style={{ flex: 1, color: colors.onInk, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>
          {text}
        </Text>
        <ToastAction label="Undo" onPress={onUndo} />
        <ToastAction label="Open" onPress={onOpen} />
      </View>
    </Animated.View>
  );
}
