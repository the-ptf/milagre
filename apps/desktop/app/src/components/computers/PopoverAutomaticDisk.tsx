import { useEffect, useState } from "react";
import { formatDisk, pausesBusyProcesses } from "@milagre/shared/computer-resources";
import type { ComputerSettings } from "@milagre/shared/computer-settings";
import type { MilagreBridge } from "../../electron";
import { buttonClass } from "../primitives/Button";
import { Checkbox } from "../primitives/Checkbox";
import { PauseActionChoice } from "./PauseActionChoice";

/** The automatic close, as a checkbox. Where it starts is the Clean up marker on the memory bar above. */
export function PopoverAutomatic({ settings, save }: { settings: ComputerSettings; save: (patch: Partial<ComputerSettings>) => Promise<unknown> }) {
  return (
    <div className="flex items-start gap-2.5">
      <Checkbox
        checked={settings.autoClean}
        aria-label="Close unused things automatically"
        onCheckedChange={(on) => void save({ autoClean: on === true })}
        className="mt-0.5"
      />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-13 text-ink">Close unused things automatically</span>
        <span className="text-12 text-ink-3">Starts at {settings.cleanup}% memory.</span>
      </span>
    </div>
  );
}

/** The automatic pause, as a checkbox with what it does underneath, on a computer whose processes can be tracked. Where it starts is the marker on the Processor bar above. */
export function PopoverAutoPause({
  settings,
  save,
  platform,
}: {
  settings: ComputerSettings;
  save: (patch: Partial<ComputerSettings>) => Promise<unknown>;
  platform?: string;
}) {
  if (!pausesBusyProcesses(platform)) return null;
  return (
    <div className="grid gap-1.5">
      <div className="flex items-start gap-2.5">
        <Checkbox
          checked={settings.autoPause}
          aria-label="Pause or stop busy things automatically"
          onCheckedChange={(on) => void save({ autoPause: on === true })}
          className="mt-0.5"
        />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-13 text-ink">Pause or stop busy things automatically</span>
          <span className="text-12 text-ink-3">Starts at {settings.pauseCpu}% processor.</span>
        </span>
      </div>
      {settings.autoPause && (
        <div className="pl-[26px]">
          <PauseActionChoice settings={settings} save={save} />
        </div>
      )}
    </div>
  );
}

/** The disk in one line: how much is left, and how much Milagre Clean could free. The clean up itself stays in Settings. */
export function PopoverDisk({
  bridge,
  free,
  total,
  onOpenSettings,
}: {
  bridge: Pick<MilagreBridge, "checkComputerDisk">;
  free: number | null;
  total: number | null;
  onOpenSettings: () => void;
}) {
  const [canGo, setCanGo] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    void bridge.checkComputerDisk().then(
      (check) => live && setCanGo(check.canGo),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [bridge]);
  return (
    <div className="flex items-center gap-3">
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-13 text-ink">Disk{free !== null && total !== null ? `: ${formatDisk(free)} free of ${formatDisk(total)}` : ""}</span>
        <span className="text-12 text-ink-3">
          {canGo === null ? "Checking what can be cleaned…" : canGo > 0 ? `${formatDisk(canGo)} can be cleaned` : "Nothing to clean right now"}
        </span>
      </span>
      <button type="button" onClick={onOpenSettings} className={buttonClass({ variant: "secondary", size: 28 })}>
        Review
      </button>
    </div>
  );
}
