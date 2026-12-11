import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { usePanelWidth } from "../agents/panel-width";
import { ResizeHandle } from "../primitives/ResizeHandle";

const ENTER = "fade-in var(--duration-base) var(--ease-enter)";
const TASK_CHAT_MAX = 960;
const THREAD_MIN = 360;

/** The boxed look of a side panel, as the Chat's own panels have it. */
export const SIDE_CARD = "panel-grain overflow-hidden rounded-window bg-surface shadow-card";

type Frame = { className: string; style: CSSProperties; handle: ReactNode; row: string; page: string };

function useSplitWidth(active: boolean) {
  const [width, setWidth] = useState(Infinity);
  useEffect(() => {
    const row = active ? document.querySelector<HTMLElement>("[data-routine-split]") : null;
    if (!row) return;
    const observer = new ResizeObserver(() => setWidth(row.getBoundingClientRect().width));
    observer.observe(row);
    return () => observer.disconnect();
  }, [active]);
  return active ? width : Infinity;
}

/**
 * How the Chat column sits beside a page: the main Chat fills the window, a Routine's Run Chat is a card beside its list,
 * and an Orchestrator task's Chat takes the side panel's place beside the conversation, boxed and resizable like it.
 * `row` and `page` are the classes of the row holding both and of the page's own column while a Chat is open.
 * The task's Chat never runs under the panels docked on the window's right (Paradise, the Browser, a simulator): it
 * shrinks to the room they leave, and when the conversation beside it would drop under `THREAD_MIN`, the conversation
 * steps aside and the Chat takes the whole row until there is room again.
 */
export function useChatPaneFrame(view: string, runPaneOpen: boolean): Frame {
  const panel = usePanelWidth("orchestratorChat");
  const task = view === "orchestrator" && runPaneOpen;
  const room = useSplitWidth(task);
  const list = { row: "min-h-0 flex-1 gap-3 pt-[var(--window-chrome-height)]", page: "flex min-h-0 w-[420px] shrink-0 flex-col" };
  if (!runPaneOpen) return { className: "flex-1", style: { animation: ENTER }, handle: null, ...list };
  const flat = { animation: ENTER, "--window-chrome-height": "0px" } as CSSProperties;
  if (!task) return { className: "min-w-0 flex-1 rounded-window border border-line bg-surface [&_.chat-column]:pt-4", style: flat, handle: null, ...list };
  const alone = room < panel.width + THREAD_MIN;
  return {
    className: `side-chat-card relative mt-[var(--root-chrome-height)] min-w-0 ${alone ? "flex-1" : ""} ${SIDE_CARD} [&_.chat-column]:pt-4 [&_.chat-top-blur]:hidden`,
    style: { ...flat, width: panel.width },
    handle: (
      <ResizeHandle
        label="Resize the task's Chat"
        side="left"
        width={Math.min(panel.width, room)}
        min={panel.min}
        max={() => Math.min(TASK_CHAT_MAX, room)}
        reset={panel.reset}
        onResize={panel.onResize}
        onCommit={panel.onCommit}
      />
    ),
    row: "min-h-0 flex-1",
    page: alone ? "hidden" : "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
  };
}
