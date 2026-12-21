import { useSyncExternalStore } from "react";

/** The listeners of a small store: `subscribe` fits useSyncExternalStore. */
export function listenerSet() {
  const listeners = new Set<() => void>();
  return {
    notify() {
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    count: () => listeners.size,
  };
}

/** One value the whole app reads, kept in memory only. */
export function sharedValue<T>(initial: T) {
  let value = initial;
  const { notify, subscribe } = listenerSet();
  const get = () => value;
  const set = (next: T) => {
    if (Object.is(next, value)) return;
    value = next;
    notify();
  };
  return { get, set, subscribe, useValue: () => useSyncExternalStore(subscribe, get) };
}

/** The store of each client, made on first use. */
export function perClient<C extends object, S>(create: (client: C) => S) {
  const stores = new WeakMap<C, S>();
  return (client: C): S => {
    const found = stores.get(client);
    if (found) return found;
    const store = create(client);
    stores.set(client, store);
    return store;
  };
}

/** A store's state, or `idle` while there is no store to read. */
export function useStoreState<S>(store: { subscribe: (listener: () => void) => () => void; get: () => S } | null, idle: S): S {
  return useSyncExternalStore(store?.subscribe ?? NOTHING, store?.get ?? (() => idle));
}
const NOTHING = () => () => {};
