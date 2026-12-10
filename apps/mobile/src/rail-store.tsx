import { createContext, use, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

/**
 * A side rail's buttons, as the iPhone Duo's system bars place them in its sensor column: navigation (Back, Close) on
 * top, then the screen's actions. Only the newest screen that put buttons on a rail shows them, so a page pushed over
 * another, or inside a sheet's own Stack, takes the rail until it goes.
 */
export type RailEntry = { id: number; node: ReactNode; order: number; owner: number };

export type RailStore = {
  entries: () => RailEntry[];
  subscribe: (listener: () => void) => () => void;
  add: (entry: RailEntry) => void;
  remove: (entry: RailEntry) => void;
  changed: () => void;
};

export const RAIL_NAVIGATION = 0;
export const RAIL_ACTIONS = 1;
/** Buttons a full-screen viewer keeps at the foot of the rail, as its floating toolbar would be at the foot of a screen. */
export const RAIL_BOTTOM = 100;
/** The narrowest side safe area that holds a button: the iPhone Duo's sensor column. */
export const RAIL_MIN_WIDTH = 44;

export function createRailStore(): RailStore {
  let entries: RailEntry[] = [];
  const listeners = new Set<() => void>();
  const set = (next: RailEntry[]) => {
    entries = next;
    for (const listener of listeners) listener();
  };
  return {
    entries: () => entries,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    add: (entry) => set([...entries, entry]),
    remove: (entry) => set(entries.filter((each) => each !== entry)),
    changed: () => set([...entries]),
  };
}

export function shownRailEntries(entries: RailEntry[]) {
  const owner = Math.max(-1, ...entries.map((entry) => entry.owner));
  return entries.filter((entry) => entry.owner === owner).sort((a, b) => a.order - b.order);
}

/** The rail a sheet or full-screen page draws in its own side column; none outside one. */
export const RailContext = createContext<{ store: RailStore; on: boolean } | null>(null);

/** The open side panel's buttons, which the window rail shows under the panel's Close in place of the Chat's. */
export const panelRail = createRailStore();

/** A side panel's contents: its rail buttons go on the window rail while it is `open` on a window with a rail. */
export function PanelRail({ open, children }: { open: boolean; children: ReactNode }) {
  const value = useMemo(() => ({ store: panelRail, on: open }), [open]);
  return <RailContext value={value}>{children}</RailContext>;
}

/** The screen the buttons belong to, numbered as screens open, so the newest one wins the rail. */
export const RailOwner = createContext(0);
let owners = 0;
export function useNewRailOwner() {
  const [owner] = useState(() => ++owners);
  return owner;
}

let ids = 0;
export function useRailPublish(store: RailStore | null, node: ReactNode, order: number, on: boolean) {
  const owner = use(RailOwner);
  const entry = useRef<RailEntry | null>(null);
  entry.current ??= { id: ++ids, node, order, owner };
  const active = on && !!store && node != null && node !== false;
  useLayoutEffect(() => {
    const current = entry.current;
    if (!active || !store || !current) return;
    store.add(current);
    return () => store.remove(current);
  }, [active, store]);
  useLayoutEffect(() => {
    const current = entry.current;
    if (!current || current.node === node) return;
    current.node = node;
    if (active) store?.changed();
  });
}

/** Puts `node` on the enclosing sheet's or full-screen page's rail; returns whether it went there. */
export function useScopedRail(node: ReactNode, order: number) {
  const rail = use(RailContext);
  const on = !!rail?.on;
  useRailPublish(rail?.store ?? null, node, order, on);
  return on;
}
