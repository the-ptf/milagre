import { useState } from "react";
import { normalizeComputerSettings, type ComputerSettings } from "@milagre/shared/computer-settings";
import { CONTEXT_GRADIENT } from "@milagre/shared/context-settings";
import { RangeSlider } from "../primitives/RangeSlider";

/** The processor bar with one marker to drag: where the automatic pause starts. Saved when the pointer is released. */
export function ProcessorLimit({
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
  const [draft, setDraft] = useState<number | null>(null);
  const limit = draft ?? settings.pauseCpu;
  const commit = () => {
    if (draft === null) return;
    void save({ pauseCpu: draft });
    setDraft(null);
  };
  return (
    <div data-processor-limit className="relative h-12" onPointerUp={commit} onBlur={commit}>
      <div
        role="img"
        aria-label={`Processor ${percent}% in use; pause starts at ${limit}%`}
        className="absolute inset-x-0 top-7 h-1.5 overflow-hidden rounded-full bg-line-strong"
      >
        <div
          className="absolute inset-0 rounded-full"
          style={{ background: CONTEXT_GRADIENT, clipPath: `inset(0 ${100 - Math.max(0, Math.min(100, percent))}% 0 0 round 3px)` }}
        />
      </div>
      <span
        className={`absolute top-0 -translate-x-1/2 text-11 font-medium tabular-nums ${settings.autoPause ? "text-ink" : "text-ink-3"}`}
        style={{ left: `${limit}%` }}
      >
        {limit}%
      </span>
      <div className="absolute inset-0">
        <RangeSlider
          variant="context"
          label="Pause at"
          value={limit}
          min={0}
          max={100}
          step={5}
          disabled={!ready}
          handleColor="var(--ink)"
          onValueChange={(next) => setDraft(normalizeComputerSettings({ ...settings, pauseCpu: next }).pauseCpu)}
        />
      </div>
    </div>
  );
}
