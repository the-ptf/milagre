import { useState } from "react";
import { BotIcon, Globe02Icon, PauseIcon, PlayIcon, ServerStack01Icon, SourceCodeSquareIcon, StopIcon } from "@hugeicons/core-free-icons";
import { formatMemory, type ComputerItem } from "@milagre/shared/computer-resources";
import { busyRows } from "@milagre/shared/computer-items";
import { ipcErrorMessage } from "@milagre/shared/result";
import type { MilagreBridge } from "../../electron";
import { IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";

const ICONS = { agent: BotIcon, browser: Globe02Icon, terminal: SourceCodeSquareIcon, server: ServerStack01Icon } as const;
const SHOWN = 4;

/** In the memory card: what is in use right now with its processor share, and Pause or Close for each, so nothing needs the Settings page. */
export function PopoverInUse({
  items,
  bridge,
  refresh,
}: {
  items: ComputerItem[] | undefined;
  bridge: Pick<MilagreBridge, "freeComputerItems" | "pauseComputerItem">;
  refresh: () => void;
}) {
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = busyRows(items);
  if (!rows.length) return null;
  const act = (work: Promise<unknown>) =>
    void work.then(
      () => (setError(null), refresh()),
      (failure) => setError(ipcErrorMessage(failure)),
    );
  return (
    <div className="flex flex-col gap-1">
      <ul>
        {(all ? rows : rows.slice(0, SHOWN)).map((row) => (
          <li key={row.id} data-in-use-row={row.id} className="group flex min-h-10 items-center gap-2.5 rounded-control px-2 py-1 hover:bg-hover">
            <Icon icon={ICONS[row.icon]} size={14} className="shrink-0 text-ink-3" />
            <span className="grid min-w-0 flex-1">
              <span className="truncate text-13 text-ink">{row.title}</span>
              <span className={`truncate text-12 ${row.cpu >= 80 ? "text-orange-ink" : "text-ink-3"}`}>{row.detail}</span>
            </span>
            <span className="text-12 tabular-nums text-ink-2 group-hover:hidden group-focus-within:hidden">{formatMemory(row.bytes)}</span>
            <span className="hidden gap-1 group-hover:flex group-focus-within:flex">
              {row.pausable && (
                <IconButton
                  size={24}
                  label={`${row.paused ? "Resume" : "Pause"} ${row.title}`}
                  icon={row.paused ? PlayIcon : PauseIcon}
                  onClick={() => act(bridge.pauseComputerItem({ id: row.id, paused: !row.paused }))}
                />
              )}
              {row.closable && (
                <IconButton
                  size={24}
                  label={`Close ${row.title}`}
                  icon={StopIcon}
                  variant="danger-ghost"
                  onClick={() => act(bridge.freeComputerItems({ ids: [row.id] }))}
                />
              )}
            </span>
          </li>
        ))}
      </ul>
      {rows.length > SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="self-start rounded-control px-2 py-1 text-12 text-ink-2 hover:bg-hover">
          {all ? "Show less" : `Show ${rows.length - SHOWN} more`}
        </button>
      )}
      {error && (
        <p role="alert" className="text-11 text-red-ink">
          {error}
        </p>
      )}
    </div>
  );
}
