import { useRef, useState } from "react";
import { AiChat02Icon, BubbleChatIcon, KanbanIcon, Settings01Icon, Sun03Icon, TimeScheduleIcon } from "@hugeicons/core-free-icons";
import { requestAngeloSettings } from "../../lib/angelo-settings-request";
import type { AngeloView } from "../../lib/orchestrator-store";
import { ChipChevron } from "../primitives/Chip";
import { MenuLabel, MenuRow, MenuSeparator, Popover } from "../primitives/Popover";
import { Mascot } from "./Mascot";

const VIEWS = [
  { value: "chat", label: "Chat", icon: BubbleChatIcon },
  { value: "today", label: "Today", icon: Sun03Icon },
  { value: "board", label: "Board", icon: KanbanIcon },
  { value: "routines", label: "Routines", icon: TimeScheduleIcon },
] as const;

/** Grok-style: Angelo's avatar and name in a capsule at the top centre; it opens the views and Angelo's options. */
export function AngeloPill({
  name,
  color,
  projects,
  needs,
  view,
  boardShown,
  onView,
  onAssistant,
}: {
  name: string;
  color: string;
  projects: number;
  needs: number;
  view: AngeloView;
  boardShown: boolean;
  onView: (view: AngeloView) => void;
  onAssistant: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const views = VIEWS.filter((entry) => boardShown || entry.value !== "board");
  const current = views.find((entry) => entry.value === view) ?? VIEWS[0];
  const choose = (run: () => void) => () => {
    setOpen(false);
    run();
  };
  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-angelo-pill
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={needs > 0 ? `${name}, ${current.label}, ${needs} waiting for you` : `${name}, ${current.label}`}
        onClick={() => setOpen(!open)}
        className="status-pill no-drag relative z-[60] flex h-7 max-w-[280px] min-w-0 items-center gap-1.5 rounded-full pr-2 pl-1 transition-[background-color,scale] aria-expanded:[--status-pill-ring:var(--line-strong)] active:scale-press"
      >
        <Mascot size={20} color={color} still />
        <span className="truncate text-12 font-semibold text-ink">{name}</span>
        {current.value !== "chat" && <span className="shrink-0 text-12 text-ink-3">{current.label}</span>}
        {needs > 0 && (
          <span className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-orange-tint px-1 text-11 font-semibold text-orange-ink tabular-nums">
            {needs}
          </span>
        )}
        <ChipChevron />
      </button>
      {open && (
        <Popover anchor={trigger} align="center" width={260} label={name} data-angelo-menu onClose={() => setOpen(false)}>
          <div className="flex items-center gap-3 px-2 pt-1.5 pb-2.5">
            <Mascot size={36} color={color} still />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-15 font-semibold text-ink">{name}</span>
              <span className="truncate text-12 text-ink-3">
                {projects} {projects === 1 ? "Project" : "Projects"}
                {needs > 0 && ` · ${needs} waiting for you`}
              </span>
            </div>
          </div>
          <MenuSeparator />
          <MenuLabel>View</MenuLabel>
          {views.map((entry) => (
            <MenuRow
              key={entry.value}
              role="menuitemradio"
              icon={entry.icon}
              title={entry.label}
              checked={entry.value === current.value}
              onClick={choose(() => onView(entry.value))}
            />
          ))}
          <MenuSeparator />
          <MenuRow icon={AiChat02Icon} title={`Open ${name}'s Chat`} onClick={choose(onAssistant)} />
          <MenuRow icon={Settings01Icon} title={`${name} settings`} onClick={choose(requestAngeloSettings)} />
        </Popover>
      )}
    </>
  );
}
