import { Platform, View } from "react-native";
import { Stack } from "expo-router";
import { FilterIcon, PencilEdit02Icon } from "./icon-data";
import { Icon } from "./icons";
import type { MenuSection } from "./primitives/menu";
import { HeaderButton, PullDown } from "./ui";
import { toolbarMenuSections } from "./toolbar-menu";

/** The Chats list's bar buttons: a menu with what the list and its rows show and adding or linking Projects, and New Chat. */
export function ChatListToolbar({ sections, onSelect, onNewChat }: { sections: MenuSection[]; onSelect: (id: string) => void; onNewChat: () => void }) {
  const label = "Filters and more";
  if (Platform.OS === "ios")
    return (
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Menu icon="line.3.horizontal.decrease" accessibilityLabel={label}>
          {toolbarMenuSections(sections, onSelect)}
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Button icon="square.and.pencil" accessibilityLabel="New Chat" onPress={onNewChat} />
      </Stack.Toolbar>
    );
  return (
    <Stack.Toolbar placement="right">
      <Stack.Toolbar.View>
        <PullDown label={label} title={label} sections={sections} onSelect={onSelect}>
          <View style={{ width: 36, height: 36, alignItems: "center", justifyContent: "center" }}>
            <Icon icon={FilterIcon} tone="ink" size={20} />
          </View>
        </PullDown>
      </Stack.Toolbar.View>
      <Stack.Toolbar.View>
        <HeaderButton label="New Chat" icon={PencilEdit02Icon} onPress={onNewChat} />
      </Stack.Toolbar.View>
    </Stack.Toolbar>
  );
}
