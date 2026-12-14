import { useSyncExternalStore } from "react";
import * as SecureStore from "expo-secure-store";

export function phoneSetting<T>(initial: T, read: () => Promise<T>, save: (value: T) => Promise<void>) {
  let value = initial;
  let loading: Promise<void> | undefined;
  let changed = false;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((listener) => listener());
  const load = () => {
    if (changed) return Promise.resolve(value);
    loading ??= read()
      .then((saved) => {
        if (changed || Object.is(value, saved)) return;
        value = saved;
        notify();
      })
      .catch(() => {
        loading = undefined;
      });
    return loading.then(() => value);
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    void load();
    return () => {
      listeners.delete(listener);
    };
  };
  const set = (next: T) => {
    changed = true;
    value = next;
    notify();
    return save(next);
  };
  const get = () => value;
  const useSetting = (): [T, (next: T) => Promise<void>] => [useSyncExternalStore(subscribe, get), set];
  return Object.assign(useSetting, { get, load });
}

/** A value kept on this device only, loaded on first subscription. */
export function deviceSetting<T>(
  key: string,
  initial: T,
  parse: (saved: string) => T,
  serialize: (value: T) => string,
  { whenMissing = initial, reportFailures = false }: { whenMissing?: T; reportFailures?: boolean } = {},
) {
  return phoneSetting(
    initial,
    async () => {
      const saved = await SecureStore.getItemAsync(key);
      return saved === null ? whenMissing : parse(saved);
    },
    async (next) => {
      const saving = SecureStore.setItemAsync(key, serialize(next), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
      await (reportFailures ? saving : saving.catch(() => {}));
    },
  );
}
