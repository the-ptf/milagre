import { Settings01Icon } from "@hugeicons/core-free-icons";
import Tooltip from "@/components/primitives/Tooltip";
import { IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { ComputerUpdatesButton } from "./ComputerUpdatesButton";
import { useSidebarKeys } from "./use-sidebar-keys";

export function SettingsButton({ collapsed, onOpenSettings }: { collapsed: boolean; onOpenSettings?: () => void }) {
  const keys = useSidebarKeys();
  return (
    <div className={collapsed ? "flex flex-col-reverse items-center gap-1" : "flex items-center"}>
      <ComputerUpdatesButton />
      <Tooltip label="Settings" shortcut={keys.settings} align={collapsed ? "start" : "end"}>
        <IconButton size={32} data-update-settings="" label="Settings" onClick={onOpenSettings}>
          <Icon icon={Settings01Icon} size={16} />
        </IconButton>
      </Tooltip>
    </div>
  );
}
