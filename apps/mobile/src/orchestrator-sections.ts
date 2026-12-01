import type { BoardColumn } from "@milagre/shared/orchestrator";
import { parseSections, sectionOpen, type SectionState } from "@milagre/shared/orchestrator-thread";
import { deviceSetting } from "./device-setting";

const sectionsSetting = deviceSetting<SectionState>("milagre.orchestrator-sections.v1", {}, parseSections, JSON.stringify);

/** Which task list sections are open on this device, and a toggle that remembers the choice, as desktop does. */
export function useOrchestratorSections() {
  const [state, set] = sectionsSetting();
  return {
    open: (column: BoardColumn) => sectionOpen(state, column),
    toggle: (column: BoardColumn) => set({ ...state, [column]: !sectionOpen(state, column) }),
  };
}
