import { useState } from "react";
import { BotIcon, Globe02Icon, ServerStack01Icon, SourceCodeSquareIcon, Tick02Icon, UnavailableIcon } from "@hugeicons/core-free-icons";
import { formatMemory } from "@milagre/shared/computer-resources";
import type { PopoverRow } from "@milagre/shared/computer-items";
import { ipcErrorMessage } from "@milagre/shared/result";
import type { FreeState } from "../../computers-bridge";
import type { MilagreBridge } from "../../electron";
import { buttonClass } from "../primitives/Button";
import { Checkbox } from "../primitives/Checkbox";
import { Icon } from "../primitives/Icon";
import { ScrollArea } from "../primitives/ScrollArea";
import { SpinnerRing } from "../primitives/SpinnerRing";

const ICONS = { agent: BotIcon, browser: Globe02Icon, terminal: SourceCodeSquareIcon, server: ServerStack01Icon } as const;
export type Run = { row: PopoverRow; pid: number; state: FreeState | "wait" };

const size = (bytes: number) => formatMemory(bytes);
function RunMark({ state }: { state: Run["state"] }) {
  if (state === "ok")
    return (
      <span className="flex size-4 items-center justify-center rounded-full bg-green/20 text-green-ink">
        <Icon icon={Tick02Icon} size={12} />
      </span>
    );
  if (state === "forced")
    return (
      <span className="flex size-4 items-center justify-center rounded-full bg-orange/20 text-orange-ink">
        <Icon icon={Tick02Icon} size={12} />
      </span>
    );
  if (state === "quitting" || state === "forcing") return <SpinnerRing size={14} />;
  if (state === "wait") return <span className="size-3 rounded-full border border-line-strong" />;
  return <Icon icon={UnavailableIcon} size={14} className="text-ink-3" />;
}

function runDetail(run: Run): string {
  const kind = run.row.detail.split(" · ")[0];
  switch (run.state) {
    case "quitting":
      return "Closing…";
    case "forcing":
      return "Taking a while, closing it now…";
    case "ok":
      return `${kind} · closed`;
    case "forced":
      return `${kind} · closed (it needed a push)`;
    case "busy":
      return "Working right now, left open";
    case "refused":
      return "Left open";
    case "skipped":
      return "In use again, left open";
    case "failed":
      return "Couldn't close it";
    default:
      return run.row.detail;
  }
}

/** The rows of the card's list: with a checkbox while picking, then one line per item as it is closed, with Open again for what can come back. */
export function PopoverRunList({
  phase,
  rows,
  runs,
  chosen,
  restartable,
  onPick,
  onError,
  bridge,
}: {
  phase: "pick" | "work" | "done";
  rows: PopoverRow[];
  runs: Run[];
  chosen: Set<string>;
  restartable: (id: string) => boolean;
  onPick: (id: string, on: boolean) => void;
  onError: (message: string) => void;
  bridge: Pick<MilagreBridge, "restartComputerItem">;
}) {
  const [restarted, setRestarted] = useState<Set<string>>(new Set());
  return (
    <ScrollArea as="ul" className="max-h-60">
      {(phase === "pick" ? rows.map((row): Run => ({ row, pid: 0, state: "wait" })) : runs).map((run) => (
        <li key={run.row.id}>
          {phase === "pick" ? (
            <label className="flex cursor-pointer items-center gap-2.5 rounded-control px-2 py-1.5 hover:bg-hover">
              <Checkbox checked={chosen.has(run.row.id)} aria-label={run.row.title} onCheckedChange={(on) => onPick(run.row.id, on === true)} />
              <Icon icon={ICONS[run.row.icon]} size={14} className="shrink-0 text-ink-3" />
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-13 text-ink">{run.row.title}</span>
                <span className="truncate text-12 text-ink-3">{run.row.detail}</span>
              </span>
              <span className="text-12 tabular-nums text-ink-2">{size(run.row.bytes)}</span>
            </label>
          ) : (
            <div className="flex items-center gap-2.5 px-2 py-1.5">
              <span className="flex w-4 justify-center">
                <RunMark state={run.state} />
              </span>
              <span className="grid min-w-0 flex-1">
                <span className="truncate text-13 text-ink">{run.row.title}</span>
                <span className={`truncate text-12 ${run.state === "forcing" || run.state === "forced" ? "text-orange-ink" : "text-ink-3"}`}>
                  {runDetail(run)}
                </span>
              </span>
              {phase === "done" && restartable(run.row.id) && !restarted.has(run.row.id) ? (
                <button
                  type="button"
                  className={buttonClass({ variant: "secondary", size: 24 })}
                  onClick={() =>
                    void bridge.restartComputerItem({ id: run.row.id }).then(
                      () => setRestarted((current) => new Set(current).add(run.row.id)),
                      (error) => onError(ipcErrorMessage(error)),
                    )
                  }
                >
                  Open again
                </button>
              ) : (
                <span className="text-12 tabular-nums text-ink-2">
                  {restarted.has(run.row.id) ? "Opened again" : run.state === "ok" || run.state === "forced" ? `−${size(run.row.bytes)}` : size(run.row.bytes)}
                </span>
              )}
            </div>
          )}
        </li>
      ))}
    </ScrollArea>
  );
}
