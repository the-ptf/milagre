import type { ComponentProps } from "react";
import { TimeScheduleIcon, Search01Icon } from "@hugeicons/core-free-icons";
import Tooltip from "@/components/primitives/Tooltip";
import { IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { ComputersToolbarItem } from "../computers/ComputersToolbarItem";

const IS_MAC = typeof navigator !== "undefined" && /Mac/.test(navigator.userAgent);

type Props = {
  onOpenRoutines?: () => void;
  routinesActive?: boolean;
  routinesUnread?: boolean;
  onOpenCommands?: () => void;
  searchShortcut?: ComponentProps<typeof Tooltip>["shortcut"];
  onOpenComputerSettings?: (id: string | null) => void;
};

/** The sidebar bar's tools: Routines, Computers (memory) and Search. */
export function SidebarTools({ onOpenRoutines, routinesActive, routinesUnread, onOpenCommands, searchShortcut, onOpenComputerSettings }: Props) {
  return (
    <div data-sidebar-tools className="no-drag flex items-center gap-2">
      {onOpenRoutines && (
        <Tooltip label="Routines" side="bottom">
          <IconButton
            size={32}
            label={routinesUnread ? "Routines, unread Runs" : "Routines"}
            aria-pressed={routinesActive}
            data-sidebar-routines
            onClick={onOpenRoutines}
          >
            <span className="relative flex">
              <Icon icon={TimeScheduleIcon} size={16} />
              {routinesUnread && (
                <span aria-hidden data-routines-unread className="absolute -top-1 -right-1 size-2 rounded-full bg-accent ring-2 ring-canvas" />
              )}
            </span>
          </IconButton>
        </Tooltip>
      )}
      {onOpenComputerSettings && <ComputersToolbarItem onOpenSettings={onOpenComputerSettings} />}
      {onOpenCommands && (
        <Tooltip label="Search commands, Chats and Projects" side="bottom" shortcut={searchShortcut}>
          <IconButton size={32} label="Command palette" icon={Search01Icon} aria-keyshortcuts={IS_MAC ? "Meta+K" : "Control+K"} onClick={onOpenCommands} />
        </Tooltip>
      )}
    </div>
  );
}
