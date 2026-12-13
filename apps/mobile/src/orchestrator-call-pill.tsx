import { useEffect, useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, { FadeInDown, FadeOutUp, type SharedValue, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { CallDisabled02Icon, Mic01Icon, MicOff01Icon } from "./icon-data";
import { callMascot } from "@milagre/shared/call-mascot";
import { ComposerGlass } from "./composer-glass";
import { radius, space, type } from "./design-tokens";
import { Icon } from "./icons";
import { Mascot } from "./mascot";
import type { useOrchestratorCall } from "./orchestrator-call";
import { useTheme } from "./theme";
import { DISABLED_OPACITY } from "./primitives/press-style";
import { pressStyle } from "./ui";

const BARS = 18;
const ROUND = { width: 36, height: 36, borderRadius: radius.full, alignItems: "center", justifyContent: "center" } as const;
const BAR_SLOTS = Array.from({ length: BARS }, (_, slot) => slot);

/** One bar of the waveform, moved on the UI thread from the latest loudness so the pill doesn't re-render. */
function WaveBar({ slot, bars, color }: { slot: number; bars: SharedValue<number[]>; color: string }) {
  const style = useAnimatedStyle(() => {
    const value = Math.min(1, bars.get()[slot] ?? 0);
    return { height: 4 + value * 15, opacity: 0.35 + value * 0.6 };
  });
  return <Animated.View style={[{ width: 3, borderRadius: radius.full, backgroundColor: color }, style]} />;
}

/** The call on the phone: a thin pill at the top with the mascot, a waveform of whoever talks, mute and hang up. */
export function OrchestratorCallPill({ call, name, color, top }: { call: ReturnType<typeof useOrchestratorCall>; name: string; color: string; top: number }) {
  const { colors } = useTheme();
  const { phase, level, setup } = call;
  const bars = useSharedValue<number[]>(Array.from({ length: BARS }, () => 0));
  const mascot = useMemo(() => callMascot(() => level.current), [level]);
  const moving = phase === "listening" || phase === "speaking";
  useEffect(() => {
    if (!moving) {
      bars.set(Array.from({ length: BARS }, () => 0));
      return;
    }
    const timer = setInterval(() => bars.set([...bars.get().slice(1), level.current]), 110);
    return () => clearInterval(timer);
  }, [moving, bars, level]);
  if (phase === "off") return null;
  const speaking = phase === "speaking";
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, top }}>
      <Animated.View
        entering={FadeInDown.duration(240)}
        exiting={FadeOutUp.duration(200)}
        style={{
          alignSelf: "center",
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          height: 48,
          paddingLeft: space.md,
          paddingRight: space.sm,
          borderRadius: radius.full,
          borderWidth: 1,
          borderColor: colors.line,
          boxShadow: colors.shadowRaised,
        }}
      >
        <ComposerGlass radius={radius.full} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={speaking ? `Stop ${name} talking` : phase === "thinking" ? `${name} is thinking` : name}
          onPress={call.interrupt}
          style={{ width: 36, height: 36, alignItems: "center", justifyContent: "center" }}
        >
          <Mascot size={28} color={color} state={mascot[phase]} live />
        </Pressable>
        {phase === "setup" ? (
          <Text numberOfLines={1} style={{ width: 120, fontSize: type.caption1, color: colors.ink2 }}>
            {setup === null ? `Waking up ${name}'s voice…` : `Setting up ${name}'s voice · ${setup}%`}
          </Text>
        ) : call.error?.checkChat ? (
          <Text accessibilityLabel={call.error.text} style={{ width: 120, fontSize: type.caption1, color: colors.orangeInk, textAlign: "center" }}>
            Check the chat
          </Text>
        ) : (
          <View accessibilityElementsHidden style={{ width: 120, height: 20, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            {BAR_SLOTS.map((slot) => (
              <WaveBar key={slot} slot={slot} bars={bars} color={speaking ? colors.accent : colors.ink3} />
            ))}
          </View>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={phase === "muted" ? "Unmute" : "Mute"}
          accessibilityState={{ selected: phase === "muted", disabled: phase !== "listening" && phase !== "muted" }}
          disabled={phase !== "listening" && phase !== "muted"}
          onPress={call.toggleMute}
          style={({ pressed }) => [
            ROUND,
            {
              backgroundColor: phase === "muted" ? colors.ink : colors.field,
              opacity: phase !== "listening" && phase !== "muted" ? DISABLED_OPACITY.control : 1,
            },
            pressStyle({ pressed }),
          ]}
        >
          <Icon icon={phase === "muted" ? MicOff01Icon : Mic01Icon} color={phase === "muted" ? colors.onInk : colors.ink2} size={16} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="End call"
          onPress={call.end}
          style={({ pressed }) => [ROUND, { backgroundColor: colors.red }, pressStyle({ pressed })]}
        >
          <Icon icon={CallDisabled02Icon} color={colors.onRed} size={18} />
        </Pressable>
      </Animated.View>
    </View>
  );
}
