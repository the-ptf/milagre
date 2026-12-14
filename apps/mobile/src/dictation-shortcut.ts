import { useCallback } from "react";
import { useFocusEffect } from "expo-router";

type Target = { focused: () => boolean; dictating: () => boolean; available: () => boolean; toggle: () => void };
type Entry = Target & { usedAt: number };
const targets = new Set<Entry>();
const DICTATE_WITHIN = 15_000;
let dictateUntil = 0;

/** The next composer that can dictate starts dictating, if one shows up soon: a widget's voice prompt opens a new Chat. */
export function dictateWhenReady() {
  dictateUntil = Date.now() + DICTATE_WITHIN;
}

/** The current native keyboard module reports presses. Route each to one active composer. */
export function toggleDictationShortcut() {
  const entries = [...targets].filter((entry) => entry.available());
  const target = entries.find((entry) => entry.focused()) ?? entries.find((entry) => entry.dictating()) ?? entries.toSorted((a, b) => b.usedAt - a.usedAt)[0];
  if (!target) return;
  target.usedAt = Date.now();
  target.toggle();
}

export function useDictationShortcut(target: Target) {
  useFocusEffect(
    useCallback(() => {
      const entry: Entry = { ...target, usedAt: Date.now() };
      targets.add(entry);
      if (Date.now() < dictateUntil && entry.available()) {
        dictateUntil = 0;
        entry.toggle();
      }
      return () => {
        targets.delete(entry);
      };
    }, [target]),
  );
}
