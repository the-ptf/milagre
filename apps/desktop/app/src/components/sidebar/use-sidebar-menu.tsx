import { useRef, useState, type MouseEvent } from "react";
import { ContextMenu } from "../primitives/ContextMenu";
import { updateSettings, useSettings } from "../../lib/settings";
import { isSidebarEmptySpace, sidebarMenuEntries } from "./sidebar-menu";

/**
 * Right-click on the sidebar's empty space opens the layout and Chat order menu at the pointer. Escape gives focus back
 * to what had it, or to the sidebar's New button when that was nothing (a right-click on the background).
 */
export function useSidebarMenu() {
  const settings = useSettings();
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const opener = useRef<{ before: HTMLElement | null; sidebar: HTMLElement } | null>(null);
  const focusedAtPress = useRef<HTMLElement | null>(null);
  const onPointerDownCapture = () => {
    const active = document.activeElement;
    focusedAtPress.current = active instanceof HTMLElement && active !== document.body ? active : null;
  };
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    const inSidebar = event.target instanceof Node && event.currentTarget.contains(event.target);
    if (!inSidebar || !isSidebarEmptySpace(event.target, event.defaultPrevented)) return;
    event.preventDefault();
    opener.current = { before: focusedAtPress.current, sidebar: event.currentTarget };
    setPosition({ x: event.clientX, y: event.clientY });
  };
  const close = (refocus: boolean) => {
    setPosition(null);
    const from = opener.current;
    opener.current = null;
    if (!refocus || !from) return;
    const target = from.before?.isConnected ? from.before : from.sidebar.querySelector<HTMLElement>("[data-sidebar-new]");
    target?.focus();
  };
  const menu = position && <ContextMenu position={position} label="Sidebar" entries={sidebarMenuEntries(settings, updateSettings)} onClose={close} />;
  return { props: { onContextMenu, onPointerDownCapture }, menu };
}
