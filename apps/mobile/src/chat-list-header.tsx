import { Platform, View } from "react-native";
import { Stack } from "expo-router";
import { Cancel01Icon, FilterIcon, MoreHorizontalIcon, PencilEdit02Icon, Search01Icon, Settings01Icon } from "./icon-data";
import { Icon } from "./icons";
import { HeaderAction, HeaderActionGroup } from "./primitives/header-action-group";
import type { MenuSection } from "./primitives/menu";
import { HeaderButton, PullDown } from "./ui";
import { toolbarMenuSections } from "./toolbar-menu";
import { UpdateSettingsBadge } from "./update-sheet";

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

function RailMenu({ label, icon, sections, onSelect }: { label: string; icon: typeof FilterIcon; sections: MenuSection[]; onSelect: (id: string) => void }) {
  return (
    <PullDown label={label} title={label} sections={sections} onSelect={onSelect}>
      <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
        <Icon icon={icon} tone="ink" size={20} />
      </View>
    </PullDown>
  );
}

/** The Chats list's actions down an iPhone Duo's side rail, which has no room for the bar at the list's bottom. */
export function ChatListRail({
  onSearch,
  searching,
  onNewChat,
  filters,
  onSettings,
  more,
}: {
  onSearch: () => void;
  searching: boolean;
  onNewChat: () => void;
  filters: { sections: MenuSection[]; onSelect: (id: string) => void; active: boolean };
  onSettings: () => void;
  more: { sections: MenuSection[]; onSelect: (id: string) => void };
}) {
  return (
    <>
      <HeaderActionGroup>
        <HeaderAction label={searching ? "Cancel search" : "Search"} icon={searching ? Cancel01Icon : Search01Icon} onPress={onSearch} />
        <HeaderAction label="New Chat" icon={PencilEdit02Icon} onPress={onNewChat} />
      </HeaderActionGroup>
      <HeaderActionGroup>
        <RailMenu label={filters.active ? "Filters, on" : "Filters"} icon={FilterIcon} sections={filters.sections} onSelect={filters.onSelect} />
        <View>
          <HeaderAction label="Settings" icon={Settings01Icon} onPress={onSettings} />
          <UpdateSettingsBadge />
        </View>
        <RailMenu label="More" icon={MoreHorizontalIcon} sections={more.sections} onSelect={more.onSelect} />
      </HeaderActionGroup>
    </>
  );
}
