import { useSyncExternalStore } from "react";
import { PHONE_CHAT_ROW_SHOW, parseChatRowShow, type ChatRowShow } from "@milagre/shared/chat-row";
import { deviceSetting } from "./device-setting";
import { listenerSet } from "./shared-value.ts";

const KEY = "milagre.chat-row-show.v1";
const useRowShow = deviceSetting(KEY, PHONE_CHAT_ROW_SHOW, (saved) => parseChatRowShow(JSON.parse(saved), PHONE_CHAT_ROW_SHOW), JSON.stringify);

export const saveChatRowShow = (next: ChatRowShow) => void useRowShow.set(next);
export const useChatRowShow = (): ChatRowShow => useRowShow()[0];

const TICK = 30_000;
let clockNow = Date.now();
const clockListeners = listenerSet();
let clockTimer: ReturnType<typeof setInterval> | null = null;
function readClock() {
  if (Date.now() - clockNow >= TICK) clockNow = Date.now();
  return clockNow;
}
function subscribeClock(listener: () => void) {
  const unsubscribe = clockListeners.subscribe(listener);
  clockTimer ??= setInterval(() => {
    clockNow = Date.now();
    clockListeners.notify();
  }, TICK);
  return () => {
    unsubscribe();
    if (clockListeners.count() === 0 && clockTimer !== null) {
      clearInterval(clockTimer);
      clockTimer = null;
    }
  };
}
const NO_CLOCK = () => () => {};
export function useActivityClock(on: boolean): number {
  return useSyncExternalStore(on ? subscribeClock : NO_CLOCK, () => (on ? readClock() : 0));
}
