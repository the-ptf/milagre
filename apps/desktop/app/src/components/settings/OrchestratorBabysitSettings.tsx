import type { BabysitTakeOver, OrchestratorSettings } from "@milagre/shared/orchestrator";
import { useBabysitSettings } from "../../lib/babysit-settings";
import { SettingCheckbox } from "../primitives/Checkbox";
import { Select } from "../primitives/Select";
import { Group, Row } from "./SettingsGroup";

type Save = (patch: Partial<OrchestratorSettings>) => void;

const TAKE_OVER: { value: BabysitTakeOver; label: string }[] = [
  { value: "idle", label: "When the Chat is idle" },
  { value: "ask", label: "Ask once per PR" },
  { value: "now", label: "Right away" },
];

/** The "Stepping into Chats" rows that hand a sidebar Chat's PR to Angelo. */
export function BabysitSidebarRows({ settings, save }: { settings: OrchestratorSettings; save: Save }) {
  const babysit = useBabysitSettings().settings;
  return (
    <>
      <Row
        label="Babysit PRs from sidebar Chats"
        description={
          babysit?.enabled === false
            ? "Needs Babysit PRs on."
            : "Angelo babysits the PRs your Chats open in a Chat of its own and reports above the composer, so the Chat stays quiet."
        }
      >
        <SettingCheckbox
          label="Babysit PRs from sidebar Chats"
          checked={settings.babysitSidebarChats}
          onChange={(babysitSidebarChats) => save({ babysitSidebarChats })}
        />
      </Row>
      <Row label="Take over" description="Right away only reports while you work in the Chat">
        <Select<BabysitTakeOver>
          label="Take over"
          width={200}
          disabled={!settings.babysitSidebarChats}
          value={settings.babysitTakeOver}
          options={TAKE_OVER}
          onChange={(babysitTakeOver) => save({ babysitTakeOver })}
        />
      </Row>
    </>
  );
}

/** How Angelo babysits: its own tasks' PRs, its memory, what it learns and when it tells the owner. */
export function BabysittingGroup({ settings, save }: { settings: OrchestratorSettings; save: Save }) {
  return (
    <Group title="Babysitting" footer="Level, interval and stop rules come from Settings › Babysit PRs.">
      <Row label="Babysit PRs from Angelo's tasks" description="Works even with Babysit PRs off">
        <SettingCheckbox label="Babysit PRs from Angelo's tasks" checked={settings.babysitTasks} onChange={(babysitTasks) => save({ babysitTasks })} />
      </Row>
      <Row label="Use my memory" description="Passes follow what Angelo remembers about how you work">
        <SettingCheckbox label="Use my memory" checked={settings.babysitMemory} onChange={(babysitMemory) => save({ babysitMemory })} />
      </Row>
      <Row
        label="Learn from babysitting"
        description="Learns from your answers in the tray. Suggestions from code review comments stay off until you enable them in Memory."
      >
        <SettingCheckbox label="Learn from babysitting" checked={settings.babysitLearn} onChange={(babysitLearn) => save({ babysitLearn })} />
      </Row>
      <Row label="Tell me when a PR is ready" description="A notification when nothing stands between it and merging">
        <SettingCheckbox
          label="Tell me when a PR is ready"
          checked={settings.babysitNotifyReady}
          onChange={(babysitNotifyReady) => save({ babysitNotifyReady })}
        />
      </Row>
    </Group>
  );
}
