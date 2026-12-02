import type { ComputerSettings } from "@milagre/shared/computer-settings";
import { RadioGroup, RadioGroupItem } from "../primitives/RadioGroup";

const CHOICES = [
  { value: "pause", title: "Pause, then resume" },
  { value: "stop", title: "Stop for good" },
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
      className="grid-flow-col auto-cols-max gap-x-5"
    >
      {CHOICES.map((choice) => (
        <label key={choice.value} className="flex min-h-7 cursor-pointer items-center gap-2 rounded-inline pr-1 text-13 text-ink hover:bg-hover">
          <RadioGroupItem value={choice.value} />
          {choice.title}
        </label>
      ))}
    </RadioGroup>
  );
}
