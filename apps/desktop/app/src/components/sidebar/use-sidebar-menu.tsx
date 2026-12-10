import { useState, type MouseEvent } from "react";
import { ContextMenu } from "../primitives/ContextMenu";
import { updateSettings, useSettings } from "../../lib/settings";
import { isSidebarEmptySpace, sidebarMenuEntries } from "./sidebar-menu";

/** Right-click on the sidebar's empty space opens the layout and Chat order menu at the pointer. */
export function useSidebarMenu() {
  const settings = useSettings();
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const onContextMenu = (event: MouseEvent) => {
    if (!isSidebarEmptySpace(event.target, event.defaultPrevented)) return;
    event.preventDefault();
    setPosition({ x: event.clientX, y: event.clientY });
  };
  const menu = position && (
    <ContextMenu position={position} label="Sidebar" entries={sidebarMenuEntries(settings, updateSettings)} onClose={() => setPosition(null)} />
  );
  return { onContextMenu, menu };
}
