import { useRef, useState, type MouseEvent } from "react";
import { SIDEBAR_USAGE_PICKS, sidebarUsagePick } from "@milagre/shared/usage";
import { getSettings, sidebarUsagePickPatch, updateSettings, useSettings } from "../../lib/settings";
import { ContextMenu } from "../primitives/ContextMenu";

/** Right-click on the sidebar's plan usage, in any of its looks, to pick another one: the same choices as Settings › Appearance › Plan usage › Show in sidebar. */
export function useUsageAppearanceMenu(onOpen?: () => void) {
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const { usageInSidebar, appearance } = useSettings();
  const current = sidebarUsagePick(usageInSidebar, appearance.sidebarUsage);

  function onContextMenu(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    onOpen?.();
    trigger.current = event.target instanceof Element ? event.target.closest<HTMLElement>("button") : null;
    setPosition({ x: event.clientX, y: event.clientY });
  }

  const menu = position && (
    <ContextMenu
      position={position}
      label="Plan usage appearance"
      entries={[
        { heading: "Show plan usage as" },
        ...SIDEBAR_USAGE_PICKS.map((pick) => ({
          key: pick.id,
          label: pick.label,
          checked: pick.id === current,
          onSelect: () => updateSettings(sidebarUsagePickPatch(getSettings(), pick.id)),
        })),
      ]}
      onClose={(refocus) => {
        if (refocus) trigger.current?.focus();
        setPosition(null);
      }}
    />
  );

  return { onContextMenu, menu };
}
