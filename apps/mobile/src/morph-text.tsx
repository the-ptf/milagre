import { useState } from "react";
import { View, type StyleProp, type TextStyle } from "react-native";
import Animated, { Easing, LayoutAnimationConfig, LinearTransition, ReduceMotion, withDelay, withTiming } from "react-native-reanimated";
import { morphKeys } from "@milagre/shared/text-morph";
import { useMotionScale, useReducedMotion } from "./motion";

const DURATION = 380;
const EASE = Easing.bezier(0.22, 1, 0.36, 1);

/** Swaps one label for another letter by letter: shared letters slide to their new place, new ones rise in, old ones
 * rise out. Plain text with reduced motion. */
export function MorphText({ text, style, maxFontSizeMultiplier }: { text: string; style?: StyleProp<TextStyle>; maxFontSizeMultiplier?: number }) {
  const reduced = useReducedMotion();
  const scale = useMotionScale();
  const [shown, setShown] = useState(() => ({ text, ...morphKeys({ text: "", keys: [] }, text, 0) }));
  if (shown.text !== text) setShown({ text, ...morphKeys(shown, text, shown.seed) });
  const ms = Math.round(DURATION * scale);
  const config = { duration: ms, easing: EASE, reduceMotion: ReduceMotion.System };
  const enter = (delay: number) => () => {
    "worklet";
    return {
      initialValues: { opacity: 0, transform: [{ translateY: 6 }, { scale: 0.85 }] },
      animations: {
        opacity: withDelay(delay, withTiming(1, config)),
        transform: [{ translateY: withDelay(delay, withTiming(0, config)) }, { scale: withDelay(delay, withTiming(1, config)) }],
      },
    };
  };
  const exit = () => {
    "worklet";
    const out = { duration: Math.round(ms * 0.55), easing: Easing.in(Easing.quad), reduceMotion: ReduceMotion.System };
    return {
      initialValues: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
      animations: { opacity: withTiming(0, out), transform: [{ translateY: withTiming(-6, out) }, { scale: withTiming(0.85, out) }] },
    };
  };
  if (reduced || ms <= 0)
    return (
      <Animated.Text maxFontSizeMultiplier={maxFontSizeMultiplier} style={style}>
        {text}
      </Animated.Text>
    );
  const layout = LinearTransition.duration(ms).easing(EASE).reduceMotion(ReduceMotion.System);
  return (
    <LayoutAnimationConfig skipEntering>
      <View accessible accessibilityRole="text" accessibilityLabel={text} style={{ flexDirection: "row" }}>
        {[...text].map((letter, index) => (
          <Animated.Text
            key={shown.keys[index] ?? `${index}:${letter}`}
            maxFontSizeMultiplier={maxFontSizeMultiplier}
            style={style}
            entering={enter(Math.round((30 + index * 12) * scale))}
            exiting={exit}
            layout={layout}
          >
            {letter}
          </Animated.Text>
        ))}
      </View>
    </LayoutAnimationConfig>
  );
}
