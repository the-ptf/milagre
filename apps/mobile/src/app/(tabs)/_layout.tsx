import { useEffect } from "react";
import { Platform } from "react-native";
import { useSegments } from "expo-router";
import { NativeTabs } from "expo-router/unstable-native-tabs";
import CHATS_ICON from "../../../assets/tab-icons/chats.png";
import ROUTINES_ICON from "../../../assets/tab-icons/routines.png";
import PULL_REQUESTS_ICON from "../../../assets/tab-icons/pull-requests.png";
import SETTINGS_ICON from "../../../assets/tab-icons/settings.png";
import SEARCH_ICON from "../../../assets/tab-icons/search.png";
import { useSession } from "../../session";
import { useRoutinesAvailable } from "../../use-routines";
import { useUnreadRuns } from "../../tab-badges";
import { updatePending, useAppUpdates } from "../../update-sheet";
import { useTheme } from "../../theme";
import { setSearchOrigin, type SearchOrigin } from "../../search-origin";
import { FloatingTabs } from "../../floating-tabs";

const PAD_TAB_BAR_WIDTH = 440;

const ORIGINS: Record<string, SearchOrigin> = { "(chats)": "chats", "(routines)": "routines", "(pull-requests)": "pull-requests", "(settings)": "settings" };

export const unstable_settings = { anchor: "(chats)" };

/** The app's pages: the Chats list, Routines, Pull requests and Settings, and Search on its own. A Chat opens over them. */
export default function TabsLayout() {
  const { colors } = useTheme();
  const session = useSession();
  const routines = useRoutinesAvailable(session.client);
  const unreadRuns = useUnreadRuns();
  const update = updatePending(useAppUpdates().state);
  const segments: string[] = useSegments();
  const tab = segments[1];
  useEffect(() => {
    const origin = tab && ORIGINS[tab];
    if (origin) setSearchOrigin(origin);
  }, [tab]);
  const pad = Platform.OS === "ios" && Platform.isPad;
  if (Platform.OS === "android" || pad)
    return (
      <FloatingTabs
        maxWidth={pad ? PAD_TAB_BAR_WIDTH : undefined}
        tabs={[
          { name: "(chats)", label: "Chats", icon: CHATS_ICON, shown: true, badge: null },
          { name: "(routines)", label: "Routines", icon: ROUTINES_ICON, shown: routines, badge: unreadRuns ? "unread" : null },
          { name: "(pull-requests)", label: "Pull requests", icon: PULL_REQUESTS_ICON, shown: session.hosts.length > 0, badge: null },
          { name: "(settings)", label: "Settings", icon: SETTINGS_ICON, shown: true, badge: update ? "update" : null },
          { name: "(search)", label: "Search", icon: SEARCH_ICON, shown: true, badge: null },
        ]}
      />
    );
  return (
    <NativeTabs tintColor={colors.ink} minimizeBehavior="never">
      <NativeTabs.Trigger name="(chats)">
        <NativeTabs.Trigger.Icon src={CHATS_ICON} renderingMode="template" />
        <NativeTabs.Trigger.Label hidden>Chats</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(routines)" hidden={!routines}>
        <NativeTabs.Trigger.Icon src={ROUTINES_ICON} renderingMode="template" />
        <NativeTabs.Trigger.Label hidden>Routines</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Badge hidden={!unreadRuns} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(pull-requests)" hidden={!session.hosts.length}>
        <NativeTabs.Trigger.Icon src={PULL_REQUESTS_ICON} renderingMode="template" />
        <NativeTabs.Trigger.Label hidden>Pull requests</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(settings)">
        <NativeTabs.Trigger.Icon src={SETTINGS_ICON} renderingMode="template" />
        <NativeTabs.Trigger.Label hidden>Settings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Badge hidden={!update} />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(search)" role="search">
        <NativeTabs.Trigger.Icon src={SEARCH_ICON} renderingMode="template" />
        <NativeTabs.Trigger.Label hidden>Search</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
