import type { ComputerSettings } from "@milagre/shared/computer-settings";
import { RadioGroup, RadioGroupItem } from "../primitives/RadioGroup";

const CHOICES = [
  { value: "pause", title: "Pause, then resume", detail: "Frozen until the processor calms down, then it carries on where it was." },
  { value: "stop", title: "Stop for good", detail: "Closed. A preview site can be opened again from the list." },
] as const;

/** What the automatic pause does to the busy thing it picks. */
export function PauseActionChoice({
  settings,
  disabled,
  save,
}: {
  settings: ComputerSettings;
  disabled?: boolean;
  save: (patch: Partial<ComputerSettings>) => Promise<unknown>;
}) {
  return (
    <RadioGroup
      aria-label="What happens to a busy thing"
      data-pause-action
      value={settings.pauseAction}
      disabled={disabled}
      onValueChange={(pauseAction) => void save({ pauseAction: pauseAction === "stop" ? "stop" : "pause" })}
      className="gap-1"
    >
      {CHOICES.map((choice) => (
        <label key={choice.value} className="flex cursor-pointer items-start gap-2.5 rounded-inline py-1 hover:bg-hover">
          <RadioGroupItem value={choice.value} className="mt-0.5" />
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="text-13 text-ink">{choice.title}</span>
            <span className="text-12 text-ink-3">{choice.detail}</span>
          </span>
        </label>
      ))}
    </RadioGroup>
  );
}
