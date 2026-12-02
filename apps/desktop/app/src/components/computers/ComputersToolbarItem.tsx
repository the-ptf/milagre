import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { RamMemoryIcon } from "@hugeicons/core-free-icons";
import { memoryPercent } from "@milagre/shared/computer-settings";
import { useComputerItems, useComputerSettings } from "../../lib/use-computer";
import { useDismiss } from "../../lib/use-dismiss";
import { Icon } from "../primitives/Icon";
import { ScrollArea } from "../primitives/ScrollArea";
import Tooltip from "../primitives/Tooltip";
import { ComputersCard } from "./ComputersCard";

const CARD_WIDTH = 344;
const MARGIN = 12;

/** Beside Routines in the toolbar: this Mac's memory, and the card that frees what is idle. Hidden when its style is Off. */
export function ComputersToolbarItem({ onOpenSettings }: { onOpenSettings: (id: string | null) => void }) {
  const { settings, ready, save } = useComputerSettings(window.milagre);
  const shown = ready && settings.enabled && settings.toolbar !== "off";
  const { resources, refresh } = useComputerItems(window.milagre, ready);
  const trigger = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const percent = resources ? memoryPercent(resources.memory) : null;
  const hot = settings.toolbar === "full" && percent !== null && percent >= settings.warn;

  const warned = useRef(false);
  useEffect(() => {
    if (percent === null || !shown) return;
    if (percent < settings.warn - 3) warned.current = false;
    else if (percent >= settings.warn && !warned.current && settings.notifyMemory) {
      warned.current = true;
      void new Notification("Memory is high", {
        body: `${percent}% of this computer's memory is in use. Open Computers to close what is not in use.`,
        silent: true,
      });
    }
  }, [percent, shown, settings.warn, settings.notifyMemory]);

  useEffect(
    () =>
      window.milagre.onComputerNotice?.((notice) => {
        if (notice.kind === "busy") {
          const what = notice.what === "server" ? "preview site" : "Terminal";
          void new Notification(`${notice.action === "paused" ? "Paused" : "Stopped"} a busy ${what}`, {
            body: `${notice.chat ?? "A Chat"}: the processor stayed at ${settings.pauseCpu}% or more.${notice.action === "paused" ? " It resumes when you open the Chat." : ""}`,
            silent: true,
          });
        } else if (settings.notifyDisk)
          void new Notification("Disk space can be freed", { body: `${Math.round(notice.bytes / 1e9)} GB can go. Open Computers to review it.`, silent: true });
      }),
    [settings.notifyDisk, settings.pauseCpu],
  );

  const place = () => {
    const rect = trigger.current?.getBoundingClientRect();
    if (rect) setPosition({ left: Math.max(MARGIN, Math.min(rect.left, window.innerWidth - CARD_WIDTH - MARGIN)), top: rect.bottom + 8 });
  };
  const hide = () => setPosition(null);
  useDismiss(position !== null, hide, (target) => Boolean(target.closest("[data-computers-card]")) || Boolean(trigger.current?.contains(target)), place);

  if (!shown) return null;
  const label = percent === null ? "Computers" : `Computers: memory ${percent}% in use`;
  return (
    <>
      <Tooltip label="Computers" side="bottom">
        <button
          ref={trigger}
          type="button"
          data-sidebar-computers
          aria-label={label}
          aria-expanded={position !== null}
          onClick={() => (position ? hide() : place())}
          className={`flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-control px-2 text-12 tabular-nums transition-[background-color] duration-150 hover:bg-hover-2 ${hot ? "text-orange-ink" : "text-ink-2"} ${position ? "bg-hover-2" : ""}`}
        >
          <Icon icon={RamMemoryIcon} />
          {settings.toolbar === "full" && percent !== null && (
            <>
              <span aria-hidden className="block h-1 w-4 overflow-hidden rounded-full bg-line-strong">
                <span className="block h-full bg-current" style={{ width: `${percent}%` }} />
              </span>
              <span aria-hidden>{percent}%</span>
            </>
          )}
        </button>
      </Tooltip>
      {position &&
        createPortal(
          <div
            role="dialog"
            aria-label="Computers"
            data-computers-card
            className="fixed z-50 overflow-hidden rounded-window bg-surface text-ink shadow-overlay"
            style={{
              width: CARD_WIDTH,
              left: position.left,
              top: position.top,
              animation: "pop-in 180ms cubic-bezier(0.23,1,0.32,1) backwards",
              transformOrigin: "top left",
            }}
          >
            <ScrollArea as="div" className="max-h-[calc(100vh-72px)] overscroll-contain">
              <ComputersCard
                settings={settings}
                resources={resources}
                refresh={refresh}
                save={save}
                ready={ready}
                onClose={hide}
                onOpenSettings={onOpenSettings}
              />
            </ScrollArea>
          </div>,
          document.body,
        )}
    </>
  );
}
