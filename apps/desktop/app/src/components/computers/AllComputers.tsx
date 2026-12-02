import { useEffect, useState } from "react";
import { ArrowRight01Icon, ComputerIcon, LaptopIcon } from "@hugeicons/core-free-icons";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import { formatDisk, formatMemory, type ComputerResources } from "@milagre/shared/computer-resources";
import { idleList, sizeOf } from "@milagre/shared/computer-items";
import { memoryPercent } from "@milagre/shared/computer-settings";
import type { ComputerView } from "../../electron";
import { bridgeFor } from "../../lib/computer-bridge";
import { useComputers } from "../../lib/computers";
import { useComputerItems, useComputerSettings } from "../../lib/use-computer";
import { Icon } from "../primitives/Icon";
import { Group } from "../settings/SettingsGroup";
import { MiniBar } from "./MemoryBar";

type Totals = Record<string, { idle: number; canGo: number }>;
const GRID = "grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_16px] items-center gap-5 px-4";
const isDesktop = (name: string) => /studio|mini|imac/i.test(name);

function Cell({ percent, hot, top, bottom }: { percent: number; hot: boolean; top: string; bottom: string }) {
  return (
    <div className="grid min-w-0 gap-1">
      <span className={`text-13 font-medium tabular-nums ${hot ? "text-orange-ink" : "text-ink"}`}>{top}</span>
      <MiniBar percent={percent} hot={hot} />
      <span className="truncate text-12 tabular-nums text-ink-3">{bottom}</span>
    </div>
  );
}

function Row({
  id,
  name,
  subtitle,
  online,
  onOpen,
  report,
}: {
  id: string;
  name: string;
  subtitle: string;
  online: boolean;
  onOpen: () => void;
  report: (id: string, idle: number, canGo: number) => void;
}) {
  const bridge = bridgeFor(id);
  const { resources } = useComputerItems(bridge, online, id);
  const { settings } = useComputerSettings(bridge);
  const [canGo, setCanGo] = useState<number | null>(null);
  useEffect(() => {
    if (!online) return;
    let live = true;
    void bridge.checkComputerDisk().then(
      (check) => live && setCanGo(check?.canGo ?? null),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [bridge, online]);
  const idle = sizeOf(idleList(resources?.items));
  useEffect(() => report(id, idle, canGo ?? 0), [id, idle, canGo, report]);
  const percent = resources ? memoryPercent(resources.memory) : null;
  const disk: ComputerResources["disk"] = resources?.disk ?? null;
  const diskPercent = disk ? Math.round((1 - disk.available / disk.total) * 100) : 0;
  return (
    <button
      type="button"
      data-all-computers-row={name}
      onClick={onOpen}
      className={`${GRID} min-h-16 w-full py-3 text-left hover:bg-hover/50 ${online ? "" : "opacity-70"}`}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span className="text-ink-2">
          <Icon icon={isDesktop(name) ? ComputerIcon : LaptopIcon} />
        </span>
        <span className="grid min-w-0">
          <span className="truncate text-13 font-semibold text-ink">{name}</span>
          <span className="truncate text-12 text-ink-3">{subtitle}</span>
        </span>
      </span>
      {online && percent !== null ? (
        <>
          <Cell percent={percent} hot={percent >= settings.warn} top={`${percent}% memory`} bottom={idle ? `${formatMemory(idle)} not in use` : "All in use"} />
          {disk ? (
            <Cell
              percent={diskPercent}
              hot={disk.available / 1e9 < settings.diskFloor}
              top={`${formatDisk(disk.available)} free`}
              bottom={canGo ? `${formatDisk(canGo)} can go` : "Nothing to clean"}
            />
          ) : (
            <span />
          )}
        </>
      ) : (
        <span className="col-span-2 text-12 text-ink-3">{online ? "Reading…" : "Shows when it reconnects"}</span>
      )}
      <Icon icon={ArrowRight01Icon} size={14} />
    </button>
  );
}

/** Settings › All computers: one row per computer, with what is idle in memory and what can go from disk. */
export function AllComputers({ onOpenThisMac, onOpenComputer }: { onOpenThisMac: () => void; onOpenComputer: (id: string) => void }) {
  const { thisMac, computers } = useComputers();
  const [totals, setTotals] = useState<Totals>({});
  const report = (id: string, idle: number, canGo: number) =>
    setTotals((current) => (current[id]?.idle === idle && current[id]?.canGo === canGo ? current : { ...current, [id]: { idle, canGo } }));
  const online = computers.filter((computer: ComputerView) => computer.state === "online").length + 1;
  const sum = (key: "idle" | "canGo") => Object.values(totals).reduce((total, entry) => total + entry[key], 0);
  return (
    <div data-all-computers>
      <h1 className="text-22 font-semibold tracking-[-0.01em] text-ink">All computers</h1>
      <p className="mt-1 text-13 text-ink-3">
        {online} online · {computers.length + 1 - online} offline
      </p>
      <Group>
        <Row id={LOCAL_COMPUTER} name={thisMac} subtitle="This computer" online onOpen={onOpenThisMac} report={report} />
        {computers.map((computer: ComputerView) => (
          <Row
            key={computer.id}
            id={computer.id}
            name={computer.name}
            subtitle="Paired"
            online={computer.state === "online"}
            onOpen={() => onOpenComputer(computer.id)}
            report={report}
          />
        ))}
        <p className="px-4 py-3 text-12 tabular-nums text-ink-2">
          Across computers: <b className="font-semibold text-ink">{formatMemory(sum("idle"))}</b> of memory is not in use,{" "}
          <b className="font-semibold text-ink">{formatDisk(sum("canGo"))}</b> of disk can be cleaned. Open a computer to see what.
        </p>
      </Group>
    </div>
  );
}
