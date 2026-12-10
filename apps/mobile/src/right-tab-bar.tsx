import { use } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrowserIcon, Cancel01Icon, FileDiffIcon, LayersIcon, PaintBoardIcon, SmartphoneIcon } from "./icon-data";
import { PR_TONE } from "@milagre/shared/pr-blockers";
import { chrome } from "./design-tokens";
import { PanelPageTab } from "./panel-page";
import { PanelTab } from "./panel-tab";
import type { BrowserTab, PageTab } from "./panel-tabs";
import { prChoiceKey, type PrChoice } from "./pr-chat";
import { PR_ICONS } from "./pr-look";
import { GlassIconButton, PageScroll } from "./ui";
import { RailContext } from "./rail-store";

/**
 * What the right panel shows: the Worktree's Changes, the Chat's PR (when it has one), or on an iPad the Chat's
 * simulators, designs, browser or one of its pages, which open there instead of full screen.
 */
export type RightTab = "tabs" | "changes" | "pr" | "simulator" | "designs" | "browser" | "page";
export const TAB_BAR_HEIGHT = chrome.header;

const CLOSE_LABELS: Partial<Record<RightTab, string>> = { pr: "Close the PR", changes: "Close Changes", tabs: "Close Tabs" };

function prLook(choice: PrChoice) {
  const settled = choice.state === "MERGED" ? "merged" : choice.state === "CLOSED" ? "closed" : "open";
  const tone = choice.state === "MERGED" ? "purple" : choice.state === "CLOSED" ? "ink3" : "green";
  return { icon: PR_ICONS[choice.look?.icon ?? settled], tone: PR_TONE[choice.look?.tone ?? tone].icon };
}

/** The right panel's tab row: one tab per thing it holds, and the button that closes the panel. */
export function RightTabBar({
  tabs,
  shown,
  onTab,
  prTabs,
  prSelected,
  onPick,
  own,
  onClose,
}: {
  tabs: RightTab[];
  shown: RightTab | undefined;
  onTab: (tab: RightTab) => void;
  prTabs: PrChoice[];
  prSelected: (choice: PrChoice) => boolean;
  onPick: (key: string) => void;
  own: { simulator?: unknown; browser?: BrowserTab; designs?: unknown; page?: PageTab } | null;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const railed = !!use(RailContext)?.on;
  const tab = (id: RightTab, label: string, icon: typeof LayersIcon) => (
    <PanelTab key={id} label={label} icon={icon} tone="ink2" selected={shown === id} onPress={() => onTab(id)} />
  );
  return (
    <View style={{ marginTop: insets.top, height: TAB_BAR_HEIGHT, paddingLeft: 8, paddingRight: 6, flexDirection: "row", alignItems: "center", gap: 4 }}>
      <PageScroll
        horizontal
        showsHorizontalScrollIndicator={false}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustContentInsets={false}
        style={{ flex: 1, alignSelf: "stretch" }}
        contentContainerStyle={{ padding: 0, paddingBottom: 0, gap: 2, alignItems: "center" }}
      >
        {tabs.includes("tabs") && tab("tabs", "Tabs", LayersIcon)}
        {tabs.includes("changes") && tab("changes", "Changes", FileDiffIcon)}
        {tabs.includes("pr") &&
          prTabs.map((choice) => (
            <PanelTab
              key={prChoiceKey(choice)}
              label={`#${choice.number}`}
              {...prLook(choice)}
              selected={shown === "pr" && prSelected(choice)}
              onPress={() => {
                onPick(prChoiceKey(choice));
                onTab("pr");
              }}
            />
          ))}
        {!!own?.simulator && tab("simulator", "Simulator", SmartphoneIcon)}
        {!!own?.browser && !own.browser.inStrip && tab("browser", "Browser", BrowserIcon)}
        {own?.page && <PanelPageTab page={own.page} selected={shown === "page"} onPress={() => onTab("page")} />}
        {!!own?.designs && tab("designs", "Artifact", PaintBoardIcon)}
      </PageScroll>
      {!railed && <GlassIconButton label={(shown && CLOSE_LABELS[shown]) || "Close the panel"} systemImage="xmark" icon={Cancel01Icon} onPress={onClose} />}
    </View>
  );
}
