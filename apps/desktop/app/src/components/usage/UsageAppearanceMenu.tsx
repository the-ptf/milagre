import { useEffect, useRef, useState, type MouseEvent } from "react";
import { SIDEBAR_USAGE_PICKS, sidebarUsagePick, sidebarUsagePickPatch } from "@milagre/shared/usage";
import { getSettings, updateSettings, useSettings } from "../../lib/settings";
import { ContextMenu } from "../primitives/ContextMenu";

const FOCUS_FALLBACKS = ["[data-usage-button]", ".sidebar-usage-row", "[data-filters]"];

let quiet = false;

/** True while the appearance menu is open or handing focus back, when hover and focus must not open a usage card. */
export function usageMenuQuiet() {
  return quiet;
}

function setQuiet(value: boolean) {
  quiet = value;
}

/** Right-click on the sidebar's plan usage, in any of its looks, to pick another one: the same choices as Settings › Appearance › Plan usage › Show in sidebar. */
export function useUsageAppearanceMenu(onOpen?: () => void) {
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const { usageInSidebar, appearance } = useSettings();
  const current = sidebarUsagePick(usageInSidebar, appearance.sidebarUsage);

  useEffect(() => {
    if (!position) return;
    return () => {
      setQuiet(false);
    };
  }, [position]);

  function onContextMenu(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    onOpen?.();
    setQuiet(true);
    trigger.current = event.target instanceof Element ? event.target.closest<HTMLElement>("button") : null;
    setPosition({ x: event.clientX, y: event.clientY });
  }

  function restoreFocus() {
    const target = trigger.current?.isConnected
      ? trigger.current
      : FOCUS_FALLBACKS.map((selector) => document.querySelector<HTMLElement>(selector)).find(Boolean);
    setQuiet(true);
    target?.focus();
    setQuiet(false);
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
          onSelect: () => {
            updateSettings(sidebarUsagePickPatch(getSettings().appearance, pick.id));
            window.requestAnimationFrame(() => {
              if (!document.activeElement || document.activeElement === document.body) restoreFocus();
            });
          },
        })),
      ]}
      onClose={(refocus) => {
        setQuiet(false);
        if (refocus) restoreFocus();
        setPosition(null);
      }}
    />
  );

  return { onContextMenu, menu };
}
