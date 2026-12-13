import { useEffect, useState } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { withAlpha } from "@milagre/shared/themes";
import { useMotionScale, springTo } from "./motion";
import { radius } from "./design-tokens";
import { tap } from "./primitives/tap";
import { useTheme } from "./theme";

const HEIGHT = 44;
const BALL = 36;
const INSET = HEIGHT / 2;
const STOP = 6;
const SPRING = { damping: 18, stiffness: 260, mass: 0.6, reduceMotion: ReduceMotion.System };

/** The model sheet's thinking-effort slider: a filled capsule with one dot per level and a ball that springs between them,
 * drag anywhere or tap a stop. Ultra fills purple. Each new level ticks a selection haptic; VoiceOver steps it with swipe
 * up and down. */
export function EffortSlider({
  index,
  count,
  label,
  valueText,
  ultra = false,
  onChange,
}: {
  index: number;
  count: number;
  label: string;
  valueText: string;
  ultra?: boolean;
  onChange: (index: number) => void;
}) {
  const { colors, scheme } = useTheme();
  const scale = useMotionScale();
  const [width, setWidth] = useState(0);
  const span = Math.max(1, width - INSET * 2);
  const steps = Math.max(1, count - 1);
  const x = useSharedValue(0);
  const last = useSharedValue(index);

  useEffect(() => {
    last.set(index);
    x.set(width ? springTo(INSET + (span * index) / steps, SPRING, scale) : 0);
  }, [index, width, span, steps, x, last, scale]);

  const pick = (next: number) => {
    tap();
    onChange(next);
  };
  const dragging = useSharedValue(0);
  const gesture = sliderGesture({ x, last, span, steps, pick, scale, dragging });
  const fill = useAnimatedStyle(() => ({ width: x.get() + INSET }));
  const ball = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() - BALL / 2 }, { scale: 1 + dragging.get() * 0.08 }] }));

  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: valueText }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) => {
          const next = index + (event.nativeEvent.actionName === "increment" ? 1 : -1);
          if (next >= 0 && next < count) pick(next);
        }}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={{
          height: HEIGHT,
          borderRadius: radius.full,
          borderCurve: "continuous",
          backgroundColor: colors.field,
          overflow: "hidden",
          justifyContent: "center",
        }}
      >
        <Animated.View
          style={[
            {
              position: "absolute",
              left: 0,
              top: 0,
              bottom: 0,
              borderRadius: radius.full,
              backgroundColor: ultra ? withAlpha(colors.purple, 0.45) : withAlpha(colors.ink, 0.15),
            },
            fill,
          ]}
        />
        {width > 0 &&
          Array.from({ length: count }, (_, stop) => (
            <View
              key={stop}
              style={{
                position: "absolute",
                left: INSET + (span * stop) / steps - STOP / 2,
                width: STOP,
                height: STOP,
                borderRadius: radius.full,
                backgroundColor: stop <= index ? colors.ink3 : colors.ink4,
              }}
            />
          ))}
        <Animated.View
          style={[
            {
              position: "absolute",
              left: 0,
              width: BALL,
              height: BALL,
              borderRadius: radius.full,
              backgroundColor: scheme === "dark" ? colors.ink : colors.surface,
              boxShadow: colors.shadowCard,
            },
            ball,
          ]}
        />
      </View>
    </GestureDetector>
  );
}

function sliderGesture({
  x,
  last,
  span,
  steps,
  pick,
  scale,
  dragging,
}: {
  x: SharedValue<number>;
  dragging: SharedValue<number>;
  last: SharedValue<number>;
  span: number;
  steps: number;
  pick: (index: number) => void;
  scale: number;
}) {
  const toIndex = (position: number) => {
    "worklet";
    return Math.min(steps, Math.max(0, Math.round(((position - INSET) / span) * steps)));
  };
  const land = (position: number) => {
    "worklet";
    const next = toIndex(position);
    if (next !== last.get()) {
      last.set(next);
      scheduleOnRN(pick, next);
    }
  };
  return Gesture.Race(
    Gesture.Pan()
      .minDistance(2)
      .onBegin(() => {
        dragging.set(springTo(1, SPRING, scale));
      })
      .onFinalize(() => {
        dragging.set(springTo(0, SPRING, scale));
      })
      .onUpdate((event) => {
        x.set(Math.min(INSET + span, Math.max(INSET, event.x)));
        land(event.x);
      })
      .onEnd(() => {
        x.set(springTo(INSET + (span * last.get()) / steps, SPRING, scale));
      }),
    Gesture.Tap().onEnd((event) => {
      land(event.x);
      x.set(springTo(INSET + (span * toIndex(event.x)) / steps, SPRING, scale));
    }),
  );
}
