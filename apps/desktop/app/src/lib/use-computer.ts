import { useCallback, useEffect, useState } from "react";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import type { ComputerResources } from "@milagre/shared/computer-resources";
import { COMPUTER_DEFAULTS, type ComputerSettings } from "@milagre/shared/computer-settings";
import { ipcErrorMessage } from "@milagre/shared/result";
import type { MilagreBridge } from "../electron";
import { focusedOn } from "./focused-chat";

const ITEMS_REFRESH_MS = 5000;
/** A paired computer answers over the network, so six of them are asked less often than this one. */
const REMOTE_REFRESH_MS = 15_000;

export type ComputerItemsState = { resources: ComputerResources | null; error: string | null; refresh: () => void };

/** A computer's memory, CPU and what runs on it, every few seconds while `enabled`. */
export function useComputerItems(
  bridge: Pick<MilagreBridge, "readComputerResources">,
  enabled = true,
  computerId: string = LOCAL_COMPUTER,
): ComputerItemsState {
  const [state, setState] = useState<{ resources: ComputerResources | null; error: string | null }>({ resources: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const read = () =>
      bridge.readComputerResources({ items: true, focused: focusedOn(computerId) }).then(
        (resources) => live && setState({ resources, error: null }),
        (error) => live && setState((current) => ({ resources: current.resources, error: ipcErrorMessage(error) })),
      );
    void read();
    const timer = window.setInterval(() => void read(), computerId === LOCAL_COMPUTER ? ITEMS_REFRESH_MS : REMOTE_REFRESH_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [bridge, enabled, computerId, tick]);
  const refresh = useCallback(() => setTick((value) => value + 1), []);
  return { ...state, refresh };
}

export function useComputerSettings(bridge: Pick<MilagreBridge, "readComputerSettings" | "saveComputerSettings" | "onComputerSettings">) {
  const [settings, setSettings] = useState<ComputerSettings>(COMPUTER_DEFAULTS as ComputerSettings);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.resolve(bridge.readComputerSettings?.() ?? null).then(
      (value) => {
        if (!live) return;
        setSettings(value ?? (COMPUTER_DEFAULTS as ComputerSettings));
        setReady(value !== null);
      },
      (reason) => live && setError(ipcErrorMessage(reason)),
    );
    const off = bridge.onComputerSettings?.((value) => live && value && setSettings(value));
    return () => {
      live = false;
      off?.();
    };
  }, [bridge]);
  const save = useCallback(
    (patch: Partial<ComputerSettings>) => {
      setSettings((current) => ({ ...current, ...patch }));
      return bridge.saveComputerSettings(patch).then(
        (value) => (setSettings(value), setError(null)),
        (reason) => setError(ipcErrorMessage(reason)),
      );
    },
    [bridge],
  );
  return { settings, ready, error, save };
}
