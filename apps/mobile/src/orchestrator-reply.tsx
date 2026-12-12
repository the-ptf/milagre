import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { Extrapolation, ReduceMotion, interpolate, useAnimatedStyle, useSharedValue, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import * as Haptics from "expo-haptics";
import { ArrowTurnBackwardIcon, Cancel01Icon } from "./icon-data";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import { duration, lineHeight, radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { springTo, useMotionScale, useReducedMotion } from "./motion";
import { useTheme } from "./theme";
import { IconButton, pressStyle } from "./ui";

/** The message a sent prompt replies to, and who said it, for the composer's bar. */
export type ReplyDraft = { id: string; text: string; who: string };

/** The width of Angelo's side of the thread: every bubble and card of a reply shares its left and right edges. */
export const ANGELO_COLUMN = "84%";

const ARM = 64;
const MAX = 88;
const MARK = 32;
const SPRING = { duration: duration.slow, dampingRatio: 0.9, overshootClamping: true, reduceMotion: ReduceMotion.System };
const REPLY_ACTIONS = [{ name: "reply", label: "Reply" }];

/** What a reply quotes: the message's words, else its brief's title or summary. */
function quotedText(message: OrchestratorMessage) {
  return (message.text || message.brief?.title || message.brief?.summary || "").replace(/\s+/g, " ").trim().slice(0, 200);
}

export function replyDraft(message: OrchestratorMessage, name: string): ReplyDraft {
  return { id: message.id, text: quotedText(message), who: message.role === "user" ? "yourself" : name };
}

/** VoiceOver's way to reply, since it can't swipe: put on the element that reads the message. */
export function replyAccessibility(onReply: (() => void) | undefined) {
  if (!onReply) return {};
  return {
    accessibilityActions: REPLY_ACTIONS,
    onAccessibilityAction: (event: { nativeEvent: { actionName: string } }) => {
      if (event.nativeEvent.actionName === "reply") onReply();
    },
  };
}

const haptic = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

/**
 * Swipe a message right to reply to it: an arrow comes in at the left edge, fills once the swipe passes the threshold,
 * and letting go there sets the reply and springs the message back. Only a clear rightward swipe starts it, so the
 * thread still scrolls.
 */
export function ReplySwipe({ onReply, children }: { onReply: () => void; children: ReactNode }) {
  const reduced = useReducedMotion();
  const motion = useMotionScale();
  const scale = reduced ? 0 : motion;
  const shift = useSharedValue(0);
  const armed = useSharedValue(0);
  const crossed = useSharedValue(false);
  const latest = useRef(onReply);
  useLayoutEffect(() => {
    latest.current = onReply;
  });
  const reply = useCallback(() => latest.current(), []);
  const [touched, setTouched] = useState(false);
  const seen = useSharedValue(false);
  const touch = useCallback(() => setTouched(true), []);
  const pan = usePanGesture({
    maxPointers: 1,
    onBegin: () => {
      "worklet";
      if (seen.get()) return;
      seen.set(true);
      scheduleOnRN(touch);
    },
    activeOffsetX: [-10000, 18],
    failOffsetX: [-12, 10000],
    failOffsetY: [-12, 12],
    onUpdate: (event) => {
      "worklet";
      const pulled = Math.max(0, event.translationX);
      shift.set(Math.min(MAX, pulled > ARM ? ARM + (pulled - ARM) * 0.4 : pulled));
      const over = pulled >= ARM;
      if (over === crossed.get()) return;
      crossed.set(over);
      armed.set(scale > 0 ? withTiming(over ? 1 : 0, { duration: Math.round(duration.fast * scale) }) : over ? 1 : 0);
      if (over) scheduleOnRN(haptic);
    },
    onDeactivate: (event) => {
      "worklet";
      if (!event.canceled && event.translationX >= ARM) scheduleOnRN(reply);
    },
    onFinalize: () => {
      "worklet";
      crossed.set(false);
      armed.set(0);
      shift.set(springTo(0, SPRING, scale));
    },
  });
  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: shift.get() }] }));
  return (
    <GestureDetector gesture={pan}>
      <View collapsable={false}>
        {touched ? <ReplyMark shift={shift} armed={armed} /> : null}
        <Animated.View style={moved}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}

/** The arrow at a swiped message's left edge. It mounts on the first touch, so a long thread doesn't draw one per message. */
function ReplyMark({ shift, armed }: { shift: SharedValue<number>; armed: SharedValue<number> }) {
  const { colors } = useTheme();
  const mark = useAnimatedStyle(() => ({
    opacity: interpolate(shift.get(), [8, ARM * 0.6], [0, 1], Extrapolation.CLAMP),
    transform: [{ scale: interpolate(shift.get(), [0, ARM], [0.5, 1], Extrapolation.CLAMP) + armed.get() * 0.12 }],
  }));
  const filled = useAnimatedStyle(() => ({ opacity: armed.get() }));
  return (
    <View pointerEvents="none" style={styles.edge}>
      <Animated.View style={[styles.mark, { backgroundColor: colors.field }, mark]}>
        <Icon icon={ArrowTurnBackwardIcon} tone="ink2" size={16} />
        <Animated.View style={[StyleSheet.absoluteFill, styles.mark, { backgroundColor: colors.accent }, filled]}>
          <Icon icon={ArrowTurnBackwardIcon} color={colors.onAccent} size={16} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}

/** Atop a message that replies to another: its first line, tapped to go to it while it's still in the thread. */
export function ReplyQuote({ text, bar, onPress }: { text: string; bar: string; onPress?: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={`Replying to: ${text}`}
      disabled={!onPress}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [{ flexDirection: "row", alignItems: "stretch", gap: space.md }, pressStyle({ pressed })]}
    >
      <View style={[styles.bar, { backgroundColor: bar }]} />
      <Text numberOfLines={1} style={{ flex: 1, color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
        {text}
      </Text>
    </Pressable>
  );
}

/** Above the composer's field while a reply is set: who and what it answers, and X to send a plain message instead. */
export function ReplyBar({ draft, onClear }: { draft: ReplyDraft; onClear: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md, paddingLeft: space.xs }}>
      <View style={[styles.bar, { alignSelf: "stretch", backgroundColor: colors.accent }]} />
      <View accessible accessibilityLabel={`Replying to ${draft.who}: ${draft.text}`} style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>
          {`Replying to ${draft.who}`}
        </Text>
        <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
          {draft.text}
        </Text>
      </View>
      <IconButton label="Cancel reply" icon={Cancel01Icon} size={32} onPress={onClear} />
    </View>
  );
}

const styles = StyleSheet.create({
  edge: { position: "absolute", left: 0, top: 0, bottom: 0, justifyContent: "center" },
  mark: { width: MARK, height: MARK, borderRadius: radius.full, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  bar: { width: 2, borderRadius: radius.full },
});
