import { useSyncExternalStore } from "react";
import * as SecureStore from "expo-secure-store";

/** A value kept on this device only, read once at launch; the hook returns it and a setter that saves it. */
export function deviceSetting<T>(key: string, initial: T, parse: (saved: string) => T, serialize: (value: T) => string) {
  let value = initial;
  let changed = false;
  const listeners = new Set<() => void>();
  void (async () => {
    const saved = await SecureStore.getItemAsync(key).catch(() => null);
    if (changed || saved === null) return;
    value = parse(saved);
    listeners.forEach((listener) => listener());
  })();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const set = (next: T) => {
    changed = true;
    value = next;
    listeners.forEach((listener) => listener());
    void SecureStore.setItemAsync(key, serialize(value), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }).catch(() => {});
  };
  return (): [T, (next: T) => void] => [useSyncExternalStore(subscribe, () => value), set];
}
