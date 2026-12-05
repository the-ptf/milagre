import { useRef, useState } from "react";
import { Add01Icon, FolderAddIcon, PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { UI_COPY } from "@milagre/shared/model-copy";
import { IconButton } from "../primitives/Button";
import { MenuRow, Popover } from "../primitives/Popover";
import { ShortcutKeys } from "../primitives/ShortcutKeys";
import { useSidebarKeys } from "./use-sidebar-keys";

const LABEL = "New Chat or Project";

export function NewMenuButton({ onNewChat, onAddProject }: { onNewChat: () => void; onAddProject: () => void }) {
  const keys = useSidebarKeys();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const pick = (action: () => void) => () => {
    setOpen(false);
    action();
  };
  const shortcut = (label: string | undefined) => (label ? <ShortcutKeys shortcut={label} plain className="text-ink-3" /> : undefined);
  return (
    <>
      <IconButton
        ref={anchor}
        size={32}
        label={LABEL}
        icon={Add01Icon}
        side="top"
        tooltip={!open}
        aria-haspopup="menu"
        aria-expanded={open}
        data-sidebar-new
        onClick={() => setOpen((was) => !was)}
        className={open ? "bg-hover-2 text-ink" : ""}
      />
      {open && (
        <Popover anchor={anchor} align="start" label={LABEL} onClose={() => setOpen(false)} data-sidebar-new-menu>
          <MenuRow icon={PencilEdit02Icon} title={UI_COPY.newChat} trailing={shortcut(keys.newChat)} onClick={pick(onNewChat)} />
          <MenuRow icon={FolderAddIcon} title={UI_COPY.addProject} trailing={shortcut(keys.addProject)} onClick={pick(onAddProject)} />
        </Popover>
      )}
    </>
  );
}
