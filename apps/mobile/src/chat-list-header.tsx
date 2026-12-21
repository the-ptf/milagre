import { Platform, View } from "react-native";
import { useContext, useSyncExternalStore } from "react";
import { PhoneUpdates } from "./phone-updates";
import { radius } from "./design-tokens";
import { useTheme } from "./theme";
import { Stack, router } from "expo-router";
import FILTER_ICON from "../assets/header-icons/filter.png";
import { ComputerArrowUpIcon, FilterIcon, PencilEdit02Icon } from "./icon-data";
import { Icon } from "./icons";
import type { MenuSection } from "./primitives/menu";
import { HeaderButton, PullDown } from "./ui";
import { toolbarMenuSections } from "./toolbar-menu";

/** The Chats list's bar buttons: a menu with what the list and its rows show and adding or linking Projects, and New Chat. */
export function ChatListToolbar({ sections, onSelect, onNewChat }: { sections: MenuSection[]; onSelect: (id: string) => void; onNewChat: () => void }) {
  const updates = useContext(PhoneUpdates);
  const groups = useSyncExternalStore(updates.subscribe, updates.snapshot);
  const { colors } = useTheme();
  const button =
    groups.length > 0 ? (
      <Stack.Toolbar.View>
        <View>
          <HeaderButton
            label="Computers with updates"
            icon={ComputerArrowUpIcon}
            onPress={() => {
              void updates.refreshAll();
              router.push("/computer-updates");
            }}
          />
          <View
            pointerEvents="none"
            style={{ position: "absolute", right: 4, top: 4, width: 6, height: 6, borderRadius: radius.full, backgroundColor: colors.orange }}
          />
        </View>
      </Stack.Toolbar.View>
    ) : null;
  const label = "Filters and more";
  if (Platform.OS === "ios")
    return (
      <Stack.Toolbar placement="right">
        {button}
        <Stack.Toolbar.Menu icon={FILTER_ICON} iconRenderingMode="template" accessibilityLabel={label}>
          {toolbarMenuSections(sections, onSelect)}
        </Stack.Toolbar.Menu>
        <Stack.Toolbar.Button icon="square.and.pencil" accessibilityLabel="New Chat" onPress={onNewChat} />
      </Stack.Toolbar>
    );
  return (
    <Stack.Toolbar placement="right">
      {button}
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
