import { useSyncExternalStore } from "react";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import { bridgeFor } from "./computer-bridge";

const local = () => bridgeFor(LOCAL_COMPUTER);
export const readFleetSetting = () => local().fleetSetting();
export const saveFleetSetting = (enabled: boolean) => local().fleetSetting(enabled);

let enabled = false;
let stop: (() => void) | null = null;
const listeners = new Set<() => void>();

function set(value: boolean) {
  if (value === enabled) return;
  enabled = value;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!stop) {
    let acceptRead = true;
    const off = local().onFleetSetting((value) => {
      acceptRead = false;
      set(value);
    });
    void readFleetSetting()
      .then((value) => {
        if (acceptRead) set(value);
      })
      .catch(() => {});
    stop = () => {
      acceptRead = false;
      off();
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size || !stop) return;
    stop();
    stop = null;
  };
}

export const fleetEnabled = () => enabled;
export const useFleetSetting = () => useSyncExternalStore(subscribe, fleetEnabled);
