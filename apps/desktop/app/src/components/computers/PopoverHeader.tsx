import type { usageLine } from "@milagre/shared/computer-items";
import { MemoryBar, MiniBar } from "./MemoryBar";

/** This computer's memory with where Warn and Clean up sit, and its processor share under it. */
export function PopoverHeader({ usage, warn, cleanup }: { usage: ReturnType<typeof usageLine> | null; warn: number; cleanup: number }) {
  const percent = usage?.percent ?? null;
  const cpu = usage?.cpu ?? null;
  return (
    <>
      <div className="flex items-baseline justify-between">
        <div className="flex items-baseline gap-2">
          <span className={`text-20 font-semibold tabular-nums ${percent !== null && percent >= warn ? "text-orange-ink" : "text-ink"}`}>
            {percent ?? "–"}%
          </span>
          <span className="text-12 tabular-nums text-ink-2">{usage ? `${usage.used} in use` : "Checking…"}</span>
        </div>
        <span className="text-12 text-ink-3">This computer</span>
      </div>
      <MemoryBar percent={percent ?? 0} warn={warn} cleanup={cleanup} />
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
