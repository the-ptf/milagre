import { useCallback, useEffect, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";
import { lanRoutes } from "./routes-native";
import { pingComputer, type Reachability } from "./computer-actions";
import { doubtedReach } from "./reachability";
import type { SavedHost } from "./hosts-store";

const RECHECK_OFFLINE_MS = 15_000;
const last = new Map<string, Reachability>();

export function useComputerStatus(hosts: SavedHost[]): Record<string, Reachability> {
  const [status, setStatus] = useState<Record<string, Reachability>>({});
  useFocusEffect(
    useCallback(() => {
      let live = true;
      let round = 0;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const ask = async (host: SavedHost) => {
        const next = await pingComputer(host);
        if (next === "checking") return next;
        last.set(host.id, next);
        if (live) setStatus((current) => ({ ...current, [host.id]: next }));
        return next;
      };
      const check = async (doubting: boolean) => {
        const mine = ++round;
        clearTimeout(timer);
        if (doubting) setStatus((current) => Object.fromEntries(hosts.map((host) => [host.id, doubtedReach(current[host.id] ?? last.get(host.id))])));
        const found = await Promise.all(hosts.map(ask));
        if (!live || mine !== round || AppState.currentState !== "active") return;
        if (found.some((reach) => reach !== "online")) timer = setTimeout(() => void check(false), RECHECK_OFFLINE_MS);
      };
      void check(true);
      const watch = AppState.addEventListener("change", (state) => {
        if (state === "active") void check(true);
        else if (state === "background") clearTimeout(timer);
      });
      return () => {
        live = false;
        clearTimeout(timer);
        watch.remove();
      };
    }, [hosts]),
  );
  return Object.fromEntries(hosts.map((host) => [host.id, status[host.id] ?? last.get(host.id) ?? "checking"]));
}

export function useRouteChanges(hosts: SavedHost[]) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const stops = hosts.map((host) => lanRoutes.subscribe(host.id, () => setTick((tick) => tick + 1)));
    return () => stops.forEach((stop) => stop());
  }, [hosts]);
}
