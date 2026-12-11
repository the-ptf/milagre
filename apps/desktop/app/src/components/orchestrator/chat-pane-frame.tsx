import type { CSSProperties, ReactNode } from "react";
import { usePanelWidth } from "../agents/panel-width";
import { ResizeHandle } from "../primitives/ResizeHandle";

const ENTER = "fade-in var(--duration-base) var(--ease-enter)";

/** The boxed look of a side panel, as the Chat's own panels have it. */
export const SIDE_CARD = "panel-grain overflow-hidden rounded-window bg-surface shadow-card";

type Frame = { className: string; style: CSSProperties; handle: ReactNode; row: string; page: string };

/**
 * How the Chat column sits beside a page: the main Chat fills the window, a Routine's Run Chat is a card beside its list,
 * and an Orchestrator task's Chat takes the side panel's place beside the conversation, boxed and resizable like it.
 * `row` and `page` are the classes of the row holding both and of the page's own column while a Chat is open.
 */
export function useChatPaneFrame(view: string, runPaneOpen: boolean): Frame {
  const panel = usePanelWidth("orchestratorChat");
  const list = { row: "min-h-0 flex-1 gap-3 pt-[var(--window-chrome-height)]", page: "flex min-h-0 w-[420px] shrink-0 flex-col" };
  if (!runPaneOpen) return { className: "flex-1", style: { animation: ENTER }, handle: null, ...list };
  const flat = { animation: ENTER, "--window-chrome-height": "0px" } as CSSProperties;
  if (view !== "orchestrator")
    return { className: "min-w-0 flex-1 rounded-window border border-line bg-surface [&_.chat-column]:pt-4", style: flat, handle: null, ...list };
  return {
    className: `side-chat-card relative mt-[var(--root-chrome-height)] shrink-0 ${SIDE_CARD} [&_.chat-column]:pt-4 [&_.chat-top-blur]:hidden`,
    style: { ...flat, width: panel.width },
    handle: (
      <ResizeHandle
        label="Resize the task's Chat"
        side="left"
        width={panel.width}
        min={panel.min}
        max={960}
        reset={panel.reset}
        onResize={panel.onResize}
        onCommit={panel.onCommit}
      />
    ),
    row: "min-h-0 flex-1",
    page: "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
  };
}
