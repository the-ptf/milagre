import { useEffect, useState } from "react";
import { formatDisk } from "@milagre/shared/computer-resources";
import type { ComputerSettings } from "@milagre/shared/computer-settings";
import type { MilagreBridge } from "../../electron";
import { buttonClass } from "../primitives/Button";
import { Checkbox } from "../primitives/Checkbox";

/** The automatic close, as a checkbox with where it starts. The thresholds themselves stay in Settings. */
export function PopoverAutomatic({
  settings,
  save,
  onOpenSettings,
}: {
  settings: ComputerSettings;
  save: (patch: Partial<ComputerSettings>) => Promise<unknown>;
  onOpenSettings: () => void;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <Checkbox
        checked={settings.autoClean}
        aria-label="Close what nobody uses, by itself"
        onCheckedChange={(on) => void save({ autoClean: on === true })}
        className="mt-0.5"
      />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-13 text-ink">Close what nobody uses, by itself</span>
        <span className="text-12 text-ink-3">
          Starts when memory passes {settings.cleanup}%. Anything being worked on is left alone.{" "}
          <button type="button" onClick={onOpenSettings} className="text-ink-2 underline underline-offset-2 hover:text-ink">
            Change
          </button>
        </span>
      </span>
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
