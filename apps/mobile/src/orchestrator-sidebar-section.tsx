import { Text, View } from "react-native";
import type { OrchestratorSettings } from "@milagre/shared/orchestrator";
import { space } from "./design-tokens";
import { Group } from "./settings-list";
import { Toggle, useStyles } from "./ui";

type Save = (patch: Partial<OrchestratorSettings>) => void;

export function SidebarSection({ settings, save }: { settings: OrchestratorSettings; save: Save }) {
  const styles = useStyles();
  return (
    <Group inset={0}>
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle title="Notify me when a task needs me" selected={settings.notify} onPress={() => save({ notify: !settings.notify })} />
        <Text style={styles.caption}>Approvals and questions from any task.</Text>
      </View>
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle
          title="Keep task Subchats out of the sidebar"
          selected={settings.hideTaskChats}
          onPress={() => save({ hideTaskChats: !settings.hideTaskChats })}
        />
        <Text style={styles.caption}>Move one there from its card or its Subchat.</Text>
      </View>
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle
          title="Open Today links on GitHub"
          selected={settings.todayOpenOnGithub}
          onPress={() => save({ todayOpenOnGithub: !settings.todayOpenOnGithub })}
        />
        <Text style={styles.caption}>Open pull requests and GitHub issues in your default browser.</Text>
      </View>
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle title="Show the board" selected={!settings.boardHidden} onPress={() => save({ boardHidden: !settings.boardHidden })} />
        <Text style={styles.caption}>{"Adds Board to Angelo's ⋯ menu."}</Text>
      </View>
    </Group>
  );
}
