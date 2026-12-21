import type { OrchestratorSettings } from "@milagre/shared/orchestrator";
import { Group } from "./settings-list";
import { CaptionToggle } from "./orchestrator-section";

type Save = (patch: Partial<OrchestratorSettings>) => void;

export function SidebarSection({ settings, save }: { settings: OrchestratorSettings; save: Save }) {
  return (
    <Group inset={0}>
      <CaptionToggle
        title="Notify me when a task needs me"
        selected={settings.notify}
        onPress={() => save({ notify: !settings.notify })}
        caption="Approvals and questions from any task."
      />
      <CaptionToggle
        title="Keep task Subchats out of the sidebar"
        selected={settings.hideTaskChats}
        onPress={() => save({ hideTaskChats: !settings.hideTaskChats })}
        caption="Move one there from its card or its Subchat."
      />
      <CaptionToggle
        title="Open Today links on GitHub"
        selected={settings.todayOpenOnGithub}
        onPress={() => save({ todayOpenOnGithub: !settings.todayOpenOnGithub })}
        caption="Open pull requests and GitHub issues in your default browser."
      />
      <CaptionToggle
        title="Show the board"
        selected={!settings.boardHidden}
        onPress={() => save({ boardHidden: !settings.boardHidden })}
        caption="Adds Board to Angelo's menu on your computer."
      />
    </Group>
  );
}
