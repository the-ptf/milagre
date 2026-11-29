import { useSyncExternalStore } from "react";
import { ScrollView } from "react-native";
import { space } from "./design-tokens";
import { DetailPane } from "./detail-pane";
import { readOrchestratorSide, saveOrchestratorSide } from "./hosts-native";
import type { BoardItem } from "./orchestrator-board";
import type { Projects } from "./orchestrator-cards";
import { openListedTask, TasksOverview } from "./orchestrator-tasks-sheet";
import { useTicker } from "./orchestrator-thread";

let shown = true;
let changed = false;
const listeners = new Set<() => void>();
void readOrchestratorSide().then((saved) => {
  if (changed || saved === shown) return;
  shown = saved;
  listeners.forEach((listener) => listener());
});

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the owner keeps the side panel open on this device, as desktop remembers its own. */
export function useOrchestratorSideShown() {
  return useSyncExternalStore(subscribe, () => shown);
}

export function toggleSide() {
  changed = true;
  shown = !shown;
  listeners.forEach((listener) => listener());
  void saveOrchestratorSide(shown);
}

/** Beside the conversation on an iPad, as on desktop: today's numbers, where the work ran, and every task by state. */
export function OrchestratorSidePane({ width, items, projects, here }: { width: number; items: readonly BoardItem[]; projects: Projects; here: string }) {
  const now = useTicker(30_000);
  return (
    <DetailPane width={width}>
      <ScrollView contentContainerStyle={{ paddingBottom: space.xl }}>
        <TasksOverview items={items} projects={projects} now={now} here={here} onOpen={openListedTask} />
      </ScrollView>
    </DetailPane>
  );
}
