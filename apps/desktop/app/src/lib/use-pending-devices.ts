import { useCallback, useEffect, useRef, useState } from "react";
import type { PendingDevice } from "../electron";

/** Phones and computers waiting for Allow on this Mac, kept current; `answer` allows or denies one and shows who is left. */
export function usePendingDevices() {
  const [requests, setRequests] = useState<PendingDevice[]>([]);
  const heardCount = useRef(0);
  useEffect(() => {
    let live = true;
    const off = window.milagre.onDevicesPending((payload) => {
      heardCount.current += 1;
      setRequests(Array.isArray(payload?.requests) ? payload.requests : []);
    });
    void (async () => {
      try {
        const list = await window.milagre.listPendingDevices();
        if (live && !heardCount.current) setRequests(list ?? []);
      } catch {}
    })();
    return () => {
      live = false;
      off();
    };
  }, []);
  const answer = useCallback(async (key: string, allow: boolean) => {
    const heardBefore = heardCount.current;
    try {
      const left = await (allow ? window.milagre.allowDevice(key) : window.milagre.denyDevice(key));
      if (heardCount.current === heardBefore) setRequests(left);
    } catch (cause) {
      window.milagre.listPendingDevices().then(setRequests, () => {});
      throw cause;
    }
  }, []);
  return { requests, answer };
}
