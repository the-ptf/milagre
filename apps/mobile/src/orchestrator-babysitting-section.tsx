import { Text } from "react-native";
import type { OrchestratorSettings } from "@milagre/shared/orchestrator";
import { space } from "./design-tokens";
import { Group } from "./settings-list";
import { useStyles } from "./ui";
import { CaptionToggle } from "./orchestrator-section";

type Save = (patch: Partial<OrchestratorSettings>) => void;

export function BabysittingSection({ settings, save }: { settings: OrchestratorSettings; save: Save }) {
  const styles = useStyles();
  return (
    <Group inset={0}>
      <CaptionToggle
        title="Babysit PRs from Angelo's tasks"
        selected={settings.babysitTasks}
        onPress={() => save({ babysitTasks: !settings.babysitTasks })}
        caption="Works even with Babysit PRs off"
      />
      <CaptionToggle
        title="Use my memory"
        selected={settings.babysitMemory}
        onPress={() => save({ babysitMemory: !settings.babysitMemory })}
        caption="Passes follow what Angelo remembers about how you work"
      />
      <CaptionToggle
        title="Learn from babysitting"
        selected={settings.babysitLearn}
        onPress={() => save({ babysitLearn: !settings.babysitLearn })}
        caption="Learns from your answers in the tray. Suggestions from code review comments stay off until you enable them in Memory."
      />
      <CaptionToggle
        title="Tell me when a PR is ready"
        selected={settings.babysitNotifyReady}
        onPress={() => save({ babysitNotifyReady: !settings.babysitNotifyReady })}
        caption="A notification when nothing stands between it and merging"
      />
      <Text style={[styles.caption, { paddingBottom: space.md }]}>Level, interval and stop rules come from Settings › Babysit PRs.</Text>
    </Group>
  );
}
