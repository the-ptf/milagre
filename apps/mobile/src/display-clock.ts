import { useState, useSyncExternalStore } from "react";
import { useIsFocused } from "expo-router";
import { createDisplayClock } from "@milagre/shared/display-clock";
import { appActive, onAppState } from "./app-activity.ts";

const clocks = new Map<number, ReturnType<typeof createDisplayClock>>();
const NO_CLOCK = () => () => {};

export function useScreenActive() {
  const focused = useIsFocused();
  const active = useSyncExternalStore(onAppState, appActive, appActive);
  return focused && active;
}

function clockFor(intervalMs: number) {
  let clock = clocks.get(intervalMs);
  if (!clock) {
    clock = createDisplayClock({ intervalMs, isVisible: appActive, onVisibility: onAppState });
    clocks.set(intervalMs, clock);
  }
  return clock;
}

export function useDisplayNow(intervalMs: number, enabled = true) {
  const active = useScreenActive();
  const clock = clockFor(intervalMs);
  const [mountedAt] = useState(() => Date.now());
  const now = useSyncExternalStore(active && enabled ? clock.subscribe : NO_CLOCK, clock.snapshot, clock.snapshot);
  return Math.max(now, mountedAt);
}

export function useDisplayValue<T extends string | number>(intervalMs: number, compute: (now: number) => T, enabled = true) {
  const active = useScreenActive();
  const clock = clockFor(intervalMs);
  const snapshot = () => compute(clock.snapshot());
  return useSyncExternalStore(active && enabled ? clock.subscribe : NO_CLOCK, snapshot, snapshot);
}
