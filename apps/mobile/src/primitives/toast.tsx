import { useEffect, useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, { Easing, FadeInDown, FadeInUp, FadeOutDown, FadeOutUp, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Tick02Icon } from "@hugeicons/core-free-icons";
import { withAlpha } from "@milagre/shared/themes";
import { toastMs, type ToastTone } from "@milagre/shared/undo-history";
import { Icon, type IconData } from "../icons";
import { lineHeight, radius, space, type } from "../design-tokens";
import { pressStyle } from "./press-style";
import { useTheme } from "../theme";

export type ToastAction = { label: string; onPress: () => void };

export type ToastPillProps = {
  text: ReactNode;
  detail?: string;
  tone?: ToastTone;
  icon?: IconData;
  /** Drawn in place of the icon (the Orchestrator's mascot). */
  mark?: ReactNode;
  action?: ToastAction;
  actions?: ToastAction[];
  /** How long it shows; draws the line that runs out with it. */
  ms?: number;
};

/** A toast over the top of a screen, `top` points down, sliding in from above. */
export function TopToast({ top, ...pill }: ToastPillProps & { top: number }) {
  return (
    <Animated.View
      entering={FadeInUp}
      exiting={FadeOutUp}
      pointerEvents="box-none"
      style={{ position: "absolute", left: space.gutter, right: space.gutter, top, alignItems: "center" }}
    >
      <ToastPill {...pill} />
    </Animated.View>
  );
}

/** A toast over the bottom of a screen, `bottom` points up, rising in from below. */
export function BottomToast({ bottom, ...pill }: ToastPillProps & { bottom: number }) {
  return (
    <Animated.View
      entering={FadeInDown}
      exiting={FadeOutDown}
      pointerEvents="box-none"
      style={{ position: "absolute", left: space.gutter, right: space.gutter, bottom, alignItems: "center" }}
    >
      <ToastPill {...pill} />
    </Animated.View>
  );
}

function ToastMark({ tone, icon, mark }: Pick<ToastPillProps, "tone" | "icon" | "mark">) {
  const { colors } = useTheme();
  const badge = { width: 22, height: 22, borderRadius: radius.full, alignItems: "center", justifyContent: "center" } as const;
  if (mark) return <View style={{ width: 24, height: 24, alignItems: "center", justifyContent: "center" }}>{mark}</View>;
  if (tone === "success")
    return (
      <View style={[badge, { backgroundColor: colors.green }]}>
        <Icon icon={Tick02Icon} color={colors.onGreen} size={12} strokeWidth={2.8} />
      </View>
    );
  if (tone === "error")
    return (
      <View style={[badge, { backgroundColor: colors.red }]}>
        <Text style={{ color: colors.onRed, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>!</Text>
      </View>
    );
  if (icon) return <Icon icon={icon} color={withAlpha(colors.onInk, 0.75)} size={18} />;
  return null;
}

function TimeLeft({ ms }: { ms: number }) {
  const { colors } = useTheme();
  const left = useSharedValue(1);
  useEffect(() => {
    left.set(withTiming(0, { duration: ms, easing: Easing.linear }));
  }, [left, ms]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleX: left.get() }] }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          left: space.xl,
          right: space.xl,
          bottom: 0,
          height: 2,
          borderRadius: radius.full,
          backgroundColor: withAlpha(colors.onInk, 0.25),
          transformOrigin: "left",
        },
        style,
      ]}
    />
  );
}

/** The ink card every phone toast uses: a mark, the text, an optional detail line, its buttons and the time it has left. */
export function ToastPill({ text, detail, tone, icon, mark, action, actions, ms }: ToastPillProps) {
  const { colors } = useTheme();
  const buttons = actions ?? (action ? [action] : []);
  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityRole={tone === "error" ? "alert" : undefined}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: space.lg,
        maxWidth: 420,
        alignSelf: "stretch",
        minHeight: 52,
        paddingLeft: space.lg + 2,
        paddingRight: buttons.length ? space.md : space.xl,
        paddingVertical: space.md + 2,
        overflow: "hidden",
        borderRadius: radius.card,
        borderCurve: "continuous",
        backgroundColor: colors.ink,
        boxShadow: colors.shadowOverlay,
      }}
    >
      <ToastMark tone={tone} icon={icon} mark={mark} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.onInk, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>{text}</Text>
        {detail ? (
          <Text style={{ color: withAlpha(colors.onInk, 0.7), fontSize: type.footnote, lineHeight: lineHeight.footnote, marginTop: space.xxs }}>{detail}</Text>
        ) : null}
      </View>
      {buttons.map((button) => (
        <Pressable
          key={button.label}
          accessibilityRole="button"
          accessibilityLabel={button.label}
          hitSlop={8}
          onPress={button.onPress}
          style={({ pressed }) => ({
            minHeight: 36,
            minWidth: 44,
            paddingHorizontal: space.lg,
            borderRadius: radius.control,
            borderCurve: "continuous",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: withAlpha(colors.onInk, 0.14),
            ...pressStyle({ pressed }),
          })}
        >
          <Text style={{ color: colors.onInk, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "600" }}>{button.label}</Text>
        </Pressable>
      ))}
      {ms ? <TimeLeft ms={ms} /> : null}
    </View>
  );
}

/** A toast over the bottom of the screen that hides itself after a while. */
export function Toast({ text, tone, detail }: { text: string; tone?: ToastTone; detail?: string }) {
  const insets = useSafeAreaInsets();
  const ms = toastMs({ tone });
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setVisible(false), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  if (!visible) return null;
  return <BottomToast bottom={Math.max(insets.bottom + space.lg, space.xxl)} text={text} tone={tone} detail={detail} ms={ms} />;
}
