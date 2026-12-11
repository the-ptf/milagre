import { useEffect } from "react";
import type { SimulatorDevice } from "@milagre/shared/simulator";

const shown = new Map<string, SimulatorDevice | null>();

export const simulatorWasOpen = (chatId: string) => shown.has(chatId);
export const simulatorShownDevice = (chatId: string) => shown.get(chatId) ?? null;

/** Keeps whether a Chat's simulator viewer is open, and on which device, so the Chat finds it as it left it when switched back to. */
export function useRememberSimulatorPanel(chatId: string, opened: boolean, selected: SimulatorDevice | null) {
  useEffect(() => {
    if (opened) shown.set(chatId, selected);
    else shown.delete(chatId);
  }, [chatId, opened, selected]);
}
