import { useCallback, useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Path, Rect } from "react-native-svg";
import { lineHeight, radius, space, type } from "./design-tokens";
import { MusicNote01Icon } from "./icon-data";
import { Icon } from "./icons";
import { STAR, STAR_BOX } from "./logo";
import { useMotionScale, useReducedMotion } from "./motion";
import { pressStyle } from "./primitives/press-style";
import { useTheme } from "./theme";

const STAGE = { width: 320, height: 184 } as const;
const TOUCH = { x: 204, y: 66 } as const;
const SPEAKER = { x: 262, y: 74 } as const;
const BEAT = { reach: 250, touch: 750, lift: 1050, gone: 1450, chime: 2900, talk: 3900, answer: 6000, end: 8600 } as const;
const WAIT_DOTS = [0, 1, 2] as const;
const VOICE = [0.35, 0.7, 1, 0.55, 0.85, 0.45, 0.65] as const;
const ANSWER = [0.5, 0.9, 0.6, 1, 0.4, 0.75] as const;

const STEPS = [
  { title: "Touch the temple", detail: "One tap", from: 0, to: BEAT.lift },
  { title: "Wait for the chime", detail: "About 2 seconds", from: BEAT.lift, to: BEAT.talk },
  { title: "Talk to Angelo", detail: "Tap again to hang up", from: BEAT.talk, to: BEAT.end },
] as const;

type Clock = { clock: SharedValue<number> };

function Finger({ clock }: Clock) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => {
    const away = interpolate(clock.value, [BEAT.reach, BEAT.touch, BEAT.lift, BEAT.gone], [1, 0, 0, 1], Extrapolation.CLAMP);
    const eased = away * away * (3 - 2 * away);
    return {
      opacity: interpolate(away, [0.7, 1], [1, 0], Extrapolation.CLAMP),
      transform: [{ translateX: eased * 26 }, { translateY: eased * -64 }, { rotate: "22deg" }],
    };
  });
  return (
    <Animated.View style={[styles.finger, { backgroundColor: colors.surface, borderColor: colors.ink2 }, style]}>
      <View style={[styles.nail, { borderColor: colors.ink4 }]} />
    </Animated.View>
  );
}

function Ripple({ clock, delay }: Clock & { delay: number }) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => {
    const spread = interpolate(clock.value, [BEAT.touch + delay, BEAT.touch + delay + 800], [0, 1], Extrapolation.CLAMP);
    return { opacity: spread > 0 ? 1 - spread : 0, transform: [{ scale: 0.3 + spread * 0.9 }] };
  });
  return <Animated.View style={[styles.ripple, { borderColor: colors.ink }, style]} />;
}

function TouchMark({ clock }: Clock) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => ({ opacity: interpolate(clock.value, [BEAT.touch, BEAT.touch + 120], [0, 1], Extrapolation.CLAMP) }));
  return <Animated.View style={[styles.touch, { backgroundColor: colors.surface, borderColor: colors.ink }, style]} />;
}

function WaitDot({ clock, index }: Clock & { index: number }) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => {
    const lit = BEAT.lift + 250 + index * 500;
    const shown = interpolate(clock.value, [lit, lit + 180, BEAT.chime - 150, BEAT.chime], [0, 1, 1, 0], Extrapolation.CLAMP);
    return { opacity: shown, transform: [{ scale: 0.5 + shown * 0.5 }] };
  });
  return <Animated.View style={[styles.waitDot, { backgroundColor: colors.ink3 }, style]} />;
}

function Chime({ clock }: Clock) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => {
    const pop = interpolate(clock.value, [BEAT.chime, BEAT.chime + 260], [0, 1], Extrapolation.CLAMP);
    const gone = interpolate(clock.value, [BEAT.talk - 100, BEAT.talk + 200], [0, 1], Extrapolation.CLAMP);
    const ring = Math.sin(interpolate(clock.value, [BEAT.chime, BEAT.talk], [0, Math.PI * 4], Extrapolation.CLAMP));
    return {
      opacity: pop * (1 - gone),
      transform: [{ translateY: (1 - pop) * 10 - gone * 8 }, { rotate: `${ring * 9 * (1 - gone)}deg` }, { scale: 0.6 + pop * 0.4 }],
    };
  });
  return (
    <Animated.View style={[styles.chime, { backgroundColor: colors.ink }, style]}>
      <Icon icon={MusicNote01Icon} tone="onInk" size={18} />
    </Animated.View>
  );
}

function SoundWave({ clock, size, delay }: Clock & { size: number; delay: number }) {
  const { colors } = useTheme();
  const style = useAnimatedStyle(() => {
    const at = BEAT.chime + delay;
    const swell = interpolate(clock.value, [at, at + 700], [0, 1], Extrapolation.CLAMP);
    return { opacity: swell > 0 ? 1 - swell : 0, transform: [{ scale: 0.5 + swell * 0.7 }] };
  });
  return (
    <Animated.View
      style={[styles.wave, { width: size, height: size, left: SPEAKER.x - size / 2, top: SPEAKER.y - size / 2, borderColor: colors.ink2 }, style]}
    />
  );
}

function VoiceBar({ clock, from, to, level, index, color }: Clock & { from: number; to: number; level: number; index: number; color: string }) {
  const style = useAnimatedStyle(() => {
    const speaking = interpolate(clock.value, [from, from + 250, to - 250, to], [0, 1, 1, 0], Extrapolation.CLAMP);
    const beat = Math.abs(Math.sin(clock.value / 170 + index * 1.35));
    return { transform: [{ scaleY: level * (0.45 * (1 - speaking) + (0.3 + beat * 0.7) * speaking) }] };
  });
  return <Animated.View style={[styles.bar, { backgroundColor: color }, style]} />;
}

function Bubble({ clock, side }: Clock & { side: "you" | "angelo" }) {
  const { colors } = useTheme();
  const you = side === "you";
  const from = you ? BEAT.talk : BEAT.answer;
  const to = you ? BEAT.answer : BEAT.end;
  const style = useAnimatedStyle(() => {
    const shown = interpolate(clock.value, [from, from + 220], [0, 1], Extrapolation.CLAMP);
    return { opacity: shown, transform: [{ translateY: (1 - shown) * 8 }, { scale: 0.94 + shown * 0.06 }] };
  });
  const tone = you ? colors.ink2 : colors.ink;
  return (
    <Animated.View
      style={[styles.bubble, you ? styles.you : styles.angelo, { backgroundColor: you ? colors.field : colors.surface, borderColor: colors.line }, style]}
    >
      {you ? null : (
        <Svg width={14} height={14} viewBox={`${STAR_BOX.x} ${STAR_BOX.y} ${STAR_BOX.size} ${STAR_BOX.size}`}>
          <Path d={STAR} fill={colors.ink} />
        </Svg>
      )}
      {(you ? VOICE : ANSWER).map((level, index) => (
        <VoiceBar key={`${side}-${level}`} clock={clock} from={from} to={to} level={level} index={index} color={tone} />
      ))}
    </Animated.View>
  );
}

function Glasses() {
  const { colors } = useTheme();
  return (
    <Svg width={STAGE.width} height={STAGE.height} style={StyleSheet.absoluteFill}>
      <Path d="M152 74 L258 74 C276 74 284 82 290 100 L294 112" stroke={colors.ink} strokeWidth={11} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Path d="M72 80 C76 74 82 74 86 80" stroke={colors.ink} strokeWidth={6} strokeLinecap="round" fill="none" />
      <Path
        d="M26 70 H62 C70 70 73 75 72 83 L69 103 C67 114 60 120 50 120 H42 C32 120 26 114 24 104 L20 84 C18 75 20 70 26 70 Z"
        fill={colors.field}
        stroke={colors.ink}
        strokeWidth={7}
        strokeLinejoin="round"
      />
      <Path
        d="M92 68 H148 C157 68 160 73 159 82 L155 106 C153 118 144 125 132 125 H116 C104 125 96 119 93 107 L87 83 C85 73 86 68 92 68 Z"
        fill={colors.field}
        stroke={colors.ink}
        strokeWidth={8}
        strokeLinejoin="round"
      />
      <Path d="M104 106 L124 82" stroke={colors.surface} strokeWidth={5} strokeLinecap="round" />
      <Path d="M36 102 L48 84" stroke={colors.surface} strokeWidth={4} strokeLinecap="round" />
      <Rect x={SPEAKER.x - 9} y={SPEAKER.y - 1.5} width={16} height={3} rx={1.5} fill={colors.ink4} />
    </Svg>
  );
}

function Step({ clock, index }: Clock & { index: number }) {
  const { colors } = useTheme();
  const step = STEPS[index]!;
  const fill = useAnimatedStyle(() => ({
    transform: [{ scaleX: interpolate(clock.value, [step.from, step.to], [0, 1], Extrapolation.CLAMP) }],
  }));
  const reached = useAnimatedStyle(() => ({
    color: interpolateColor(clock.value, [step.from, step.from + 180], [colors.ink3, colors.ink]),
  }));
  return (
    <View style={styles.step}>
      <View style={[styles.track, { backgroundColor: colors.lineStrong }]}>
        <Animated.View style={[styles.trackFill, { backgroundColor: colors.ink }, fill]} />
      </View>
      <Animated.Text style={[styles.stepTitle, reached]}>{step.title}</Animated.Text>
      <Text style={[styles.stepDetail, { color: colors.ink3 }]}>{step.detail}</Text>
    </View>
  );
}

export function GlassesHowItWorks() {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const scale = useMotionScale();
  const clock = useSharedValue<number>(reduced ? BEAT.end : 0);
  const play = useCallback(() => {
    if (reduced) {
      clock.set(BEAT.end);
      return;
    }
    clock.set(0);
    clock.set(withTiming(BEAT.end, { duration: Math.round(BEAT.end * scale), easing: Easing.linear }));
  }, [clock, reduced, scale]);
  useEffect(play, [play]);
  return (
    <Pressable
      accessibilityRole={reduced ? "text" : "button"}
      accessibilityLabel={`How it works. ${STEPS.map((step) => `${step.title}. ${step.detail}.`).join(" ")}`}
      accessibilityHint={reduced ? undefined : "Plays the animation again"}
      disabled={reduced}
      onPress={play}
      style={({ pressed }) => [styles.card, { backgroundColor: colors.surface, borderColor: colors.line }, pressStyle({ pressed, kind: "row" })]}
    >
      <View style={[styles.scene, { backgroundColor: colors.inset }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={STAGE}>
          <SoundWave clock={clock} size={64} delay={0} />
          <SoundWave clock={clock} size={96} delay={220} />
          <Glasses />
          <TouchMark clock={clock} />
          <Ripple clock={clock} delay={0} />
          <Ripple clock={clock} delay={180} />
          <View style={styles.wait}>
            {WAIT_DOTS.map((index) => (
              <WaitDot key={index} clock={clock} index={index} />
            ))}
          </View>
          <Chime clock={clock} />
          <Bubble clock={clock} side="you" />
          <Bubble clock={clock} side="angelo" />
          <Finger clock={clock} />
        </View>
      </View>
      <View style={styles.steps}>
        {STEPS.map((step, index) => (
          <Step key={step.title} clock={clock} index={index} />
        ))}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.card, borderCurve: "continuous", borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  scene: { alignItems: "center", overflow: "hidden" },
  finger: {
    position: "absolute",
    left: TOUCH.x - 2,
    top: TOUCH.y - 84,
    width: 32,
    height: 88,
    borderRadius: radius.full,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "flex-end",
    paddingBottom: space.sm,
  },
  nail: { width: 16, height: 18, borderRadius: radius.chip, borderWidth: 1.5 },
  ripple: { position: "absolute", left: TOUCH.x - 30, top: TOUCH.y + 8 - 30, width: 60, height: 60, borderRadius: radius.full, borderWidth: 2 },
  touch: { position: "absolute", left: TOUCH.x - 5, top: TOUCH.y + 8 - 5, width: 10, height: 10, borderRadius: radius.full, borderWidth: 2 },
  wait: { position: "absolute", left: SPEAKER.x - 72, top: 100, flexDirection: "row", gap: space.sm },
  waitDot: { width: 8, height: 8, borderRadius: radius.full },
  chime: {
    position: "absolute",
    left: SPEAKER.x - 17,
    top: SPEAKER.y - 54,
    width: 34,
    height: 34,
    borderRadius: radius.full,
    alignItems: "center",
    justifyContent: "center",
  },
  wave: { position: "absolute", borderRadius: radius.full, borderWidth: 2 },
  bubble: {
    position: "absolute",
    height: 34,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.full,
  },
  you: { left: 52, top: 138 },
  angelo: { right: 8, top: 124 },
  bar: { width: 3, height: 18, borderRadius: radius.full },
  steps: { flexDirection: "row", gap: space.md, padding: space.lg },
  step: { flex: 1, gap: space.xxs },
  track: { height: 3, borderRadius: radius.full, overflow: "hidden", marginBottom: space.xs },
  trackFill: { height: 3, borderRadius: radius.full, transformOrigin: "left" },
  stepTitle: { fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" },
  stepDetail: { fontSize: type.caption1, lineHeight: lineHeight.caption1 },
});
