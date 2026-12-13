import { preferenceStorage as localStorage } from "./preference-storage.ts";

/** A store of one of this device's preferences, kept as JSON under `key` and read again when another window changes it. */
export function deviceStore<T>(key: string, parse: (raw: unknown) => T, empty: T) {
  const load = (): T => {
    try {
      return parse(JSON.parse(localStorage.getItem(key) ?? "{}"));
    } catch {
      return empty;
    }
  };
  let current: T | undefined;
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const get = () => (current ??= load());
  const set = (next: T) => {
    current = next;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
    listeners.forEach((listener) => listener());
  };
  window.addEventListener("storage", (event) => {
    if (event.key !== key) return;
    current = load();
    listeners.forEach((listener) => listener());
  });
  return { subscribe, get, set };
}
