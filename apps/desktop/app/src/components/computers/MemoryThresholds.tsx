import { useState } from "react";
import { normalizeComputerSettings, type ComputerSettings } from "@milagre/shared/computer-settings";
import { ContextBar } from "../ContextBar";
import { RangeSlider } from "../primitives/RangeSlider";

const NAMES = { noun: "Memory", first: "Warn", second: "Clean up" };

/** The memory bar with two markers to drag: Warn (orange) and Clean up (dark). Saved when the pointer is released. */
export function MemoryThresholds({
  percent,
  settings,
  ready,
  save,
}: {
  percent: number;
  settings: ComputerSettings;
  ready: boolean;
  save: (patch: Partial<ComputerSettings>) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<ComputerSettings | null>(null);
  const shown = draft ?? settings;
  const commit = () => {
    if (!draft) return;
    void save({ warn: draft.warn, cleanup: draft.cleanup });
    setDraft(null);
  };
  return (
    <div data-computer-thresholds className="relative" onPointerUp={commit} onBlur={commit}>
      <ContextBar percent={percent} settings={{ buttonThreshold: shown.warn, autoThreshold: shown.cleanup }} names={NAMES} editable />
      <div className="absolute inset-0">
        <RangeSlider
          variant="context"
          label="Warn at"
          value={shown.warn}
          min={0}
          max={100}
          disabled={!ready}
          onValueChange={(warn) => setDraft(normalizeComputerSettings({ ...shown, warn: Math.min(warn, 90) }))}
          secondary={{
            label: "Clean up at",
            value: shown.cleanup,
            min: 0,
            max: 100,
            disabled: !ready,
            onValueChange: (cleanup) => setDraft(normalizeComputerSettings({ ...shown, cleanup })),
          }}
        />
      </div>
    </div>
  );
}
