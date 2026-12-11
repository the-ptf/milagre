import { useMemo, type ReactNode } from "react";
import { Keyboard, View } from "react-native";
import Animated, { Easing, ReduceMotion, useSharedValue, withTiming, type EntryAnimationsValues, type ExitAnimationsValues } from "react-native-reanimated";
import { ROUTINE_FORM_STEPS, type RoutineFormStep } from "@milagre/shared/routine-form";
import { duration, easing } from "./design-tokens";
import { useMotionScale, useReducedMotion } from "./motion";

const curve = Easing.bezier(...easing.slide);

export function useRoutineStepMotion() {
  const reduced = useReducedMotion();
  const speed = useMotionScale();
  const exitDirection = useSharedValue(0);
  const animations = useMemo(() => {
    const timing = { duration: duration.slow * speed, easing: curve, reduceMotion: ReduceMotion.System };
    const enter = (direction: number) => (values: EntryAnimationsValues) => {
      "worklet";
      return {
        initialValues: { transform: [{ translateX: direction * values.targetWidth }] },
        animations: { transform: [{ translateX: withTiming(0, timing) }] },
      };
    };
    return {
      forward: enter(1),
      backward: enter(-1),
      exit: (values: ExitAnimationsValues) => {
        "worklet";
        return {
          initialValues: { transform: [{ translateX: 0 }] },
          animations: { transform: [{ translateX: withTiming(exitDirection.get() * values.currentWidth, timing) }] },
        };
      },
    };
  }, [exitDirection, speed]);
  return {
    prepare: (current: RoutineFormStep, next: RoutineFormStep) => {
      Keyboard.dismiss();
      const forward = ROUTINE_FORM_STEPS.indexOf(next) > ROUTINE_FORM_STEPS.indexOf(current);
      exitDirection.set(forward ? -1 : 1);
      return forward ? "forward" : "backward";
    },
    animations: reduced || !speed ? null : animations,
  } as const;
}

export function RoutineStepMotion({
  step,
  direction,
  animations,
  height,
  children,
}: {
  step: RoutineFormStep;
  direction: "forward" | "backward" | null;
  animations: ReturnType<typeof useRoutineStepMotion>["animations"];
  height?: number;
  children: ReactNode;
}) {
  return (
    <View collapsable={false} style={[height === undefined ? { flex: 1 } : { height }, { overflow: "hidden" }]}>
      <Animated.View key={step} style={{ flex: 1 }} entering={direction ? animations?.[direction] : undefined} exiting={animations?.exit}>
        {children}
      </Animated.View>
    </View>
  );
}
