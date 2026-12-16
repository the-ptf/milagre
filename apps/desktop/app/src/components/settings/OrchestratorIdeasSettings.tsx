import { IDEAS_PER_DAY } from "@milagre/shared/orchestrator-ideas";
import type { OrchestratorSettings } from "@milagre/shared/orchestrator";
import { SettingCheckbox } from "../primitives/Checkbox";
import { Select } from "../primitives/Select";
import { Group, Row } from "./SettingsGroup";

type Save = (patch: Partial<OrchestratorSettings>) => void;

const PER_DAY = IDEAS_PER_DAY.map((count) => ({ value: String(count), label: String(count) }));
const HOURS = Array.from({ length: 24 }, (_, hour) => ({ value: String(hour), label: `${hour}:00` }));
const OFF = "off";
const FROM = [{ value: OFF, label: "Off" }, ...HOURS];

/** What Angelo may suggest unasked: follow-ups, the morning scout, how many a day, quiet hours, whether they notify and whether calls ask. */
export function OrchestratorIdeasSettings({ settings, save }: { settings: OrchestratorSettings; save: Save }) {
  const quiet = settings.ideasQuiet;
  return (
    <Group footer="Angelo never changes code, opens a pull request or messages anyone from an idea until you say Do it.">
      <Row
        label="Suggest follow-ups after my tasks"
        description="When a task finishes, Angelo looks once for related work: the same bug elsewhere, a missing test. It only reads until you say Do it."
      >
        <SettingCheckbox label="Suggest follow-ups after my tasks" checked={settings.ideasFollowUps} onChange={(ideasFollowUps) => save({ ideasFollowUps })} />
      </Row>
      <Row
        label="Scout my Projects every morning"
        description="At 9:00 Angelo reads failing checks, stuck pull requests and issues assigned to you, and suggests up to 3 things. Change the time in Angelo's Routines."
      >
        <SettingCheckbox label="Scout my Projects every morning" checked={settings.ideasScout} onChange={(ideasScout) => save({ ideasScout })} />
      </Row>
      <Row label="At most" description="A noise guard. Past it, ideas wait for tomorrow.">
        <span className="flex items-center gap-2 text-13 text-ink-2">
          <Select
            label="Ideas a day"
            width={80}
            value={String(settings.ideasPerDay)}
            options={PER_DAY}
            onChange={(value) => save({ ideasPerDay: Number(value) })}
          />
          a day
        </span>
      </Row>
      <Row label="Quiet hours" description="Ideas wait until then, and nothing notifies you.">
        <span className="flex items-center gap-2 text-13 text-ink-2">
          <Select
            label="Quiet hours from"
            width={100}
            value={quiet ? String(quiet.from) : OFF}
            options={FROM}
            onChange={(value) => {
              if (value === OFF) return save({ ideasQuiet: null });
              const from = Number(value);
              const to = quiet && quiet.to !== from ? quiet.to : (from + 1) % 24;
              save({ ideasQuiet: { from, to } });
            }}
          />
          {quiet && (
            <>
              to
              <Select
                label="Quiet hours to"
                width={100}
                value={String(quiet.to)}
                options={HOURS.filter((hour) => Number(hour.value) !== quiet.from)}
                onChange={(value) => save({ ideasQuiet: { from: quiet.from, to: Number(value) } })}
              />
            </>
          )}
        </span>
      </Row>
      <Row label="Notify me about ideas" description="On this computer and your phone, like a task that needs you">
        <SettingCheckbox label="Notify me about ideas" checked={settings.ideasNotify} onChange={(ideasNotify) => save({ ideasNotify })} />
      </Row>
      <Row label="Bring them up on calls and in Glasses mode" description="Once nothing else is waiting on you, Angelo asks “Want me to…?” and a yes does it.">
        <SettingCheckbox label="Bring them up on calls and in Glasses mode" checked={settings.ideasVoice} onChange={(ideasVoice) => save({ ideasVoice })} />
      </Row>
    </Group>
  );
}
