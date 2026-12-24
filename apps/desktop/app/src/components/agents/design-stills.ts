import { useEffect, useState, useSyncExternalStore } from "react";

/** null: the design gave no still picture, so it keeps running. */
type Still = string | null;
type Waiting = { key: string; start: () => void };

/** The still pictures of interactive designs, and the turns that run a few designs at a time to get them. */
export function createDesignStills(limit = 48, turns = 2) {
  const stills = new Map<string, Still>();
  const listeners = new Set<() => void>();
  const waiting: Waiting[] = [];
  const running = new Set<Waiting>();
  function next() {
    while (running.size < turns && waiting.length) {
      const turn = waiting.shift()!;
      running.add(turn);
      turn.start();
    }
  }
  return {
    get: (key: string) => stills.get(key),
    keep(key: string, still: Still) {
      stills.delete(key);
      stills.set(key, still);
      for (const old of stills.keys()) {
        if (stills.size <= limit) break;
        stills.delete(old);
      }
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Calls `start` when it is this design's turn to run; the returned function ends or cancels the turn. */
    takeTurn(key: string, start: () => void) {
      const turn = { key, start };
      waiting.push(turn);
      next();
      return () => {
        const at = waiting.indexOf(turn);
        if (at >= 0) waiting.splice(at, 1);
        if (running.delete(turn)) next();
      };
    },
  };
}

export const designStills = createDesignStills(256);

export const useDesignStill = (key: string) => useSyncExternalStore(designStills.subscribe, () => designStills.get(key));

export function useStillTurn(key: string, wanted: boolean) {
  const [turn, setTurn] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    const end = designStills.takeTurn(key, () => setTurn(true));
    return () => {
      end();
      setTurn(false);
    };
  }, [key, wanted]);
  return wanted && turn;
}
