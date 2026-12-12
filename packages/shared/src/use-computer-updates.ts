import { useEffect, useState, useSyncExternalStore } from "react";
import { ComputerUpdates, running, type UpdateTarget } from "./computer-updates.ts";

export function useComputerUpdates(targets: UpdateTarget[], storage: ConstructorParameters<typeof ComputerUpdates>[0]) {
  const [store] = useState(() => new ComputerUpdates(storage));
  const groups = useSyncExternalStore(store.subscribe, store.snapshot);
  const following = groups.some((group) => group.rows.some(running));
  useEffect(() => {
    void store.load();
    return store.stop;
  }, [store]);
  useEffect(() => store.setTargets(targets), [store, targets]);
  useEffect(() => {
    const timer = setInterval(() => void store.refreshAll(), 30 * 60_000);
    return () => clearInterval(timer);
  }, [store]);
  useEffect(() => {
    if (!following) return;
    const timer = setInterval(store.follow, 2000);
    return () => clearInterval(timer);
  }, [store, following]);
  return store;
}
