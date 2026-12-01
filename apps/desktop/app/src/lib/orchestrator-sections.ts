import { useSyncExternalStore } from "react";
import type { BoardColumn } from "@milagre/shared/orchestrator";
import { parseSections, sectionOpen, type SectionState } from "@milagre/shared/orchestrator-thread";
import { preferenceStorage as localStorage } from "./preference-storage.ts";

const STORAGE_KEY = "milagre.orchestratorSections";

let saved: SectionState | null = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const read = () => (saved ??= parseSections(localStorage.getItem(STORAGE_KEY)));

globalThis.window?.addEventListener("storage", (event) => {
  if (event.key !== STORAGE_KEY) return;
  saved = null;
  for (const listener of listeners) listener();
});

/** Which task list sections are open on this computer, and a toggle that remembers the choice. */
export function useOrchestratorSections() {
  const state = useSyncExternalStore(subscribe, read);
  return {
    open: (column: BoardColumn) => sectionOpen(state, column),
    toggle(column: BoardColumn) {
      saved = { ...read(), [column]: !sectionOpen(read(), column) };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
      for (const listener of listeners) listener();
    },
  };
}
