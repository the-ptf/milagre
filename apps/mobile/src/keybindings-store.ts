import { useEffect } from "react";
import { defaultKeybindings, type KeybindingCommandId, type KeybindingRule, type KeybindingsState } from "@milagre/shared/keybindings";
import type { LiveOptions } from "./live";
import { onAppActive } from "./app-activity.ts";
import { watchSignal } from "./live-signal.ts";
import { listenerSet, perClient, useStoreState } from "./shared-value.ts";

// The connected Mac's keybindings.json (core keybindings.cjs): the iPad's hardware keyboard runs its rules, and Settings ›

export type KeybindingsClient = {
  call: <T>(method: string, args: unknown[]) => Promise<T>;
  live: (path: string, options: Pick<LiveOptions, "onSignal" | "onStatus">) => { close(): void };
};
export type HostKeybindings = { state: KeybindingsState | null; error: string };

const NONE: HostKeybindings = { state: null, error: "" };

function createStore(client: KeybindingsClient) {
  let current = NONE;
  let refs = 0;
  let live: { close(): void } | null = null;
  let unwatch: (() => void) | null = null;
  const listeners = listenerSet();
  const set = (next: HostKeybindings) => {
    current = next;
    listeners.notify();
  };
  function openLive() {
    if (live || refs === 0) return;
    live = watchSignal(client, "keybindings", () => void read());
  }
  async function read() {
    try {
      const state = await client.call<KeybindingsState | null>("keybindings:read", []);
      if (!state || !Array.isArray(state.rules)) {
        set(NONE);
        return;
      }
      set({ state, error: "" });
      openLive();
    } catch (failure) {
      if (/not available from mobile/i.test((failure as Error)?.message ?? "")) set(NONE);
      else set({ state: current.state, error: failure instanceof Error ? failure.message : "Could not read keybindings." });
    }
  }
  async function write(method: string, args: unknown[]) {
    try {
      set({ state: await client.call<KeybindingsState>(method, args), error: "" });
    } catch (failure) {
      set({ state: current.state, error: failure instanceof Error ? failure.message : "Could not save keybindings." });
      throw failure;
    }
  }
  return {
    get: () => current,
    subscribe: listeners.subscribe,
    acquire() {
      refs++;
      if (refs === 1) {
        void read();
        unwatch = onAppActive(() => void read());
      }
      return () => {
        refs--;
        if (refs > 0) return;
        live?.close();
        live = null;
        unwatch?.();
        unwatch = null;
      };
    },
    read,
    setCommand: (command: KeybindingCommandId, rules: { key: string; when?: string }[]) => write("keybindings:set-command", [command, rules]),
    resetCommand: (command: KeybindingCommandId) => write("keybindings:reset-command", [command]),
    resetAll: () => write("keybindings:reset", []),
  };
}

const storeFor = perClient(createStore);

export function useHostKeybindings(client: KeybindingsClient | null) {
  const store = client ? storeFor(client) : null;
  const value = useStoreState(store, NONE);
  useEffect(() => store?.acquire(), [store]);
  return { ...value, store };
}

export function rulesOf(value: HostKeybindings): KeybindingRule[] {
  return value.state?.rules ?? DEFAULTS;
}
const DEFAULTS = defaultKeybindings();
