import { useEffect, useState } from "react";
import type { AngeloBabysitStatus } from "@milagre/shared/angelo-babysit";
import { unqualifyKey } from "@milagre/shared/chat-scopes";
import { bridgeForKey, isRemoteKey, onComputerConnection } from "./computer-bridge";

/** What Angelo is doing with the PR the Chat `key` opened, kept current from its computer's babysit:changed events. */
export function useBabysitStatus(key: string | null): AngeloBabysitStatus | null {
  const [read, setRead] = useState<{ key: string; status: AngeloBabysitStatus | null } | null>(null);
  useEffect(() => {
    if (!key) return;
    const setStatus = (status: AngeloBabysitStatus | null) => setRead({ key, status });
    const bridge = bridgeForKey(key);
    const chatId = unqualifyKey(key);
    let revision = 0;
    let active = true;
    const refresh = () => {
      const ticket = ++revision;
      void bridge
        .readBabysitStatus?.(chatId)
        .then((value) => (active && ticket === revision ? setStatus(value ?? null) : undefined))
        .catch(() => {});
    };
    const off = bridge.onBabysitChanged?.((event) => {
      if (event?.chatId === chatId) refresh();
    });
    const offRoutines = bridge.onRoutinesChanged?.(refresh);
    refresh();
    const disconnect = isRemoteKey(key) ? onComputerConnection(key, refresh, () => setStatus(null)) : undefined;
    return () => {
      active = false;
      off?.();
      offRoutines?.();
      disconnect?.();
    };
  }, [key]);
  return key && read?.key === key ? read.status : null;
}
