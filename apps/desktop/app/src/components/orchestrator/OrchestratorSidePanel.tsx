import { type TaskCard } from "../../lib/orchestrator-board";
import type { usePanelWidth } from "../agents/panel-width";
import { ResizeHandle } from "../primitives/ResizeHandle";
import { ScrollArea } from "../primitives/ScrollArea";
import { SIDE_CARD } from "./chat-pane-frame";
import { TaskListSections } from "./OrchestratorTaskList";
import type { CardEnv } from "./TaskCards";

/** Beside the conversation: every task by column, in sections that fold. */
export function OrchestratorSidePanel({
  panel,
  cards,
  env,
  onOpen,
  onPick,
}: {
  panel: ReturnType<typeof usePanelWidth>;
  cards: readonly TaskCard[];
  env: CardEnv;
  onOpen: (key: string) => void;
  onPick: (card: TaskCard) => void;
}) {
  return (
    <aside
      data-orchestrator-side-panel
      aria-label="Tasks"
      className={`relative mr-3 mb-3 flex min-h-0 shrink-0 flex-col ${SIDE_CARD}`}
      style={{ width: panel.width }}
    >
      <ResizeHandle
        label="Resize the side panel"
        side="left"
        width={panel.width}
        min={panel.min}
        max={480}
        reset={panel.reset}
        onResize={panel.onResize}
        onCommit={panel.onCommit}
      />
      <ScrollArea className="min-h-0 flex-1 px-3 pt-2 pb-6">
        <TaskListSections cards={cards} env={env} openKey={null} onOpen={onOpen} onBoard={onPick} />
      </ScrollArea>
    </aside>
  );
}
