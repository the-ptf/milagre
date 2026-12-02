import type { usageLine } from "@milagre/shared/computer-items";
import type { ComputerSettings } from "@milagre/shared/computer-settings";
import { MiniBar } from "./MemoryBar";
import { MemoryThresholds } from "./MemoryThresholds";

/** This computer's memory with Warn and Clean up markers to drag, and its processor share under it. */
export function PopoverHeader({
  usage,
  settings,
  ready,
  save,
}: {
  usage: ReturnType<typeof usageLine> | null;
  settings: ComputerSettings;
  ready: boolean;
  save: (patch: Partial<ComputerSettings>) => Promise<unknown>;
}) {
  const percent = usage?.percent ?? null;
  const cpu = usage?.cpu ?? null;
  return (
    <>
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <span className={`text-20 font-semibold tabular-nums ${percent !== null && percent >= settings.warn ? "text-orange-ink" : "text-ink"}`}>
            {percent ?? "–"}%
          </span>
          <span className="text-12 tabular-nums text-ink-2">{usage ? `${usage.used} in use` : "Checking…"}</span>
        </div>
        <span className="text-12 text-ink-3">This computer</span>
      </div>
      <MemoryThresholds percent={percent ?? 0} settings={settings} ready={ready} save={save} />
      {cpu !== null && (
        <div className="flex items-center gap-3 text-12 text-ink-2">
          <span className="w-20 shrink-0">Processor</span>
          <span className="flex-1">
            <MiniBar percent={cpu} hot={cpu >= 80} />
          </span>
          <span className={`w-8 text-right tabular-nums ${cpu >= 80 ? "text-orange-ink" : ""}`}>{cpu}%</span>
        </div>
      )}
    </>
  );
}
