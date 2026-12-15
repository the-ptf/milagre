import { Text, View } from "react-native";
import { SIDEBAR_BABYSIT_DESCRIPTION } from "@milagre/shared/angelo-babysit";
import type { BabysitTakeOver, OrchestratorSettings } from "@milagre/shared/orchestrator";
import { space } from "./design-tokens";
import { dimmed, MenuRow } from "./orchestrator-section";
import { Group } from "./settings-list";
import { Toggle, useStyles } from "./ui";

type Save = (patch: Partial<OrchestratorSettings>) => void;

const TAKE_OVER: { id: BabysitTakeOver; title: string }[] = [
  { id: "idle", title: "When the Chat is idle" },
  { id: "ask", title: "Ask once per PR" },
  { id: "now", title: "Right away" },
];

export function SteppingSection({ settings, save }: { settings: OrchestratorSettings; save: Save }) {
  const styles = useStyles();
  return (
    <Group inset={0}>
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle
          title="Suggest separate work in Chats"
          selected={!!settings.suggestSeparateWorkInChats}
          onPress={() => save({ suggestSeparateWorkInChats: !settings.suggestSeparateWorkInChats })}
        />
        <Text style={styles.caption}>When an agent finds work outside its Chat, Angelo offers to take it as a separate task. You approve each suggestion.</Text>
      </View>
      <View
        pointerEvents={settings.suggestSeparateWorkInChats ? "auto" : "none"}
        accessibilityElementsHidden={!settings.suggestSeparateWorkInChats}
        importantForAccessibility={settings.suggestSeparateWorkInChats ? "auto" : "no-hide-descendants"}
        style={dimmed(!!settings.suggestSeparateWorkInChats)}
      >
        <MenuRow
          title="Which Chats"
          value={settings.suggestionScope === "all" ? "Every Chat" : "Chats I work in"}
          sections={[
            {
              items: [
                { id: "personal", title: "Chats I work in", checked: settings.suggestionScope !== "all" },
                { id: "all", title: "Every Chat", checked: settings.suggestionScope === "all" },
              ],
            },
          ]}
          onSelect={(id) => save({ suggestionScope: id === "all" ? "all" : "personal" })}
        />
      </View>
      <View style={{ gap: space.xs, paddingVertical: space.md }}>
        <Toggle
          title="Babysit PRs from sidebar Chats"
          selected={settings.babysitSidebarChats}
          onPress={() => save({ babysitSidebarChats: !settings.babysitSidebarChats })}
        />
        <Text style={styles.caption}>Needs Babysit PRs on. {SIDEBAR_BABYSIT_DESCRIPTION}</Text>
      </View>
      <View pointerEvents={settings.babysitSidebarChats ? "auto" : "none"} style={dimmed(settings.babysitSidebarChats)}>
        <MenuRow
          title="Take over"
          subtitle="Right away only reports while you work in the Chat"
          value={TAKE_OVER.find((option) => option.id === settings.babysitTakeOver)?.title ?? "When the Chat is idle"}
          sections={[{ items: TAKE_OVER.map((option) => ({ ...option, checked: option.id === settings.babysitTakeOver })) }]}
          onSelect={(id) => save({ babysitTakeOver: TAKE_OVER.find((option) => option.id === id)?.id ?? "idle" })}
        />
      </View>
    </Group>
  );
}
