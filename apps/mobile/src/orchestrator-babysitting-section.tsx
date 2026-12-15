import { Text, View } from "react-native";
import type { OrchestratorSettings } from "@milagre/shared/orchestrator";
import { space } from "./design-tokens";
import { Group } from "./settings-list";
import { Toggle, useStyles } from "./ui";

type Save = (patch: Partial<OrchestratorSettings>) => void;

export function BabysittingSection({ settings, save }: { settings: OrchestratorSettings; save: Save }) {
  const styles = useStyles();
  return (
    <Group inset={0}>
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle title="Babysit PRs from Angelo's tasks" selected={settings.babysitTasks} onPress={() => save({ babysitTasks: !settings.babysitTasks })} />
        <Text style={styles.caption}>Works even with Babysit PRs off</Text>
      </View>
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle title="Use my memory" selected={settings.babysitMemory} onPress={() => save({ babysitMemory: !settings.babysitMemory })} />
        <Text style={styles.caption}>Passes follow what Angelo remembers about how you work</Text>
      </View>
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle title="Learn from babysitting" selected={settings.babysitLearn} onPress={() => save({ babysitLearn: !settings.babysitLearn })} />
        <Text style={styles.caption}>
          Learns from your answers in the tray. Suggestions from code review comments stay off until you enable them in Memory.
        </Text>
      </View>
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle
          title="Tell me when a PR is ready"
          selected={settings.babysitNotifyReady}
          onPress={() => save({ babysitNotifyReady: !settings.babysitNotifyReady })}
        />
        <Text style={styles.caption}>A notification when nothing stands between it and merging</Text>
      </View>
      <Text style={[styles.caption, { paddingBottom: space.md }]}>Level, interval and stop rules come from Settings › Babysit PRs.</Text>
    </Group>
  );
}
