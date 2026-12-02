import { HardDriveIcon, RamMemoryIcon } from "@hugeicons/core-free-icons";
import { formatDisk, formatMemory, type ComputerResources } from "@milagre/shared/computer-resources";
import { memoryPercent, type ComputerSettings } from "@milagre/shared/computer-settings";
import { Icon } from "../primitives/Icon";

type Part = { share: number; className: string; legend: string };
type Tick = { at: number; className: string; label: string };

function Gauge({
  icon,
  label,
  hot,
  big,
  small,
  right,
  parts,
  ticks,
}: {
  icon: typeof RamMemoryIcon;
  label: string;
  hot: boolean;
  big: string;
  small: string;
  right: string;
  parts: Part[];
  ticks: Tick[];
}) {
  return (
    <div data-computer-gauge={label} className="grid content-start gap-2 rounded-card border border-line bg-surface px-4 py-3">
      <div className="flex items-center gap-2 text-12 font-medium text-ink-2">
        <Icon icon={icon} size={14} />
        {label}
        <span className="ml-auto font-normal tabular-nums text-ink-3">{right}</span>
      </div>
      <div className="flex items-baseline gap-2 tabular-nums">
        <span className={`text-20 font-semibold ${hot ? "text-orange-ink" : "text-ink"}`}>{big}</span>
        <span className="text-12 text-ink-3">{small}</span>
      </div>
      <div role="meter" aria-label={label} className="relative flex h-1.5 w-full gap-px overflow-hidden rounded-full bg-inset">
        {parts.map((part) => (
          <span key={part.legend} className={`block h-full ${part.className}`} style={{ width: `${Math.max(0, part.share) * 100}%` }} />
        ))}
        {ticks.map((tick) => (
          <span key={tick.label} title={tick.label} className={`absolute top-0 h-full w-0.5 ${tick.className}`} style={{ left: `${tick.at}%` }} />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-11 tabular-nums text-ink-3">
        {parts.map((part) => (
          <span key={part.legend} className="flex items-center gap-1.5">
            <span aria-hidden className={`size-2 rounded-inline ${part.className}`} />
            {part.legend}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Memory and Disk side by side, drawn alike: Milagre against other, ticks where the thresholds sit, one number up top-right. */
export function ComputerGauges({ resources, settings, canGo }: { resources: ComputerResources | null; settings: ComputerSettings; canGo: number | null }) {
  const memory = resources?.memory;
  const disk = resources?.disk;
  const percent = memory ? memoryPercent(memory) : null;
  const used = memory ? memory.total - memory.available : 0;
  const milagre = memory?.milagre ?? 0;
  return (
    <div className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-3">
      <Gauge
        icon={RamMemoryIcon}
        label="Memory"
        hot={percent !== null && percent >= settings.warn}
        big={percent === null ? "–" : `${percent}%`}
        small={memory ? `${formatMemory(used)} of ${formatMemory(memory.total)}` : "Reading…"}
        right={typeof resources?.cpu === "number" ? `Busy ${Math.round(resources.cpu * 100)}%` : ""}
        parts={
          memory
            ? [
                { share: milagre / memory.total, className: "bg-accent", legend: `Milagre ${formatMemory(milagre)}` },
                { share: Math.max(0, used - milagre) / memory.total, className: "bg-ink-4", legend: `Other apps ${formatMemory(Math.max(0, used - milagre))}` },
              ]
            : []
        }
        ticks={[
          { at: settings.warn, className: "bg-orange", label: "Warn" },
          { at: settings.cleanup, className: "bg-ink", label: "Clean up" },
        ]}
      />
      {disk ? (
        <Gauge
          icon={HardDriveIcon}
          label="Disk"
          hot={disk.available / 1e9 < settings.diskFloor}
          big={`${formatDisk(disk.available)} free`}
          small={`of ${formatDisk(disk.total)}`}
          right={canGo === null ? "" : `${formatDisk(canGo)} can go`}
          parts={[
            {
              share: (disk.milagre ?? 0) / disk.total,
              className: "bg-accent",
              legend: `Milagre ${disk.milagre === null ? "measuring…" : formatDisk(disk.milagre)}`,
            },
            {
              share: Math.max(0, disk.total - disk.available - (disk.milagre ?? 0)) / disk.total,
              className: "bg-ink-4",
              legend: `Other ${formatDisk(Math.max(0, disk.total - disk.available - (disk.milagre ?? 0)))}`,
            },
          ]}
          ticks={[{ at: Math.max(0, Math.min(100, (1 - (settings.diskFloor * 1e9) / disk.total) * 100)), className: "bg-orange", label: "Clear caches" }]}
        />
      ) : (
        <p className="self-center text-12 text-ink-3">Couldn't read this computer's disk.</p>
      )}
    </div>
  );
}
