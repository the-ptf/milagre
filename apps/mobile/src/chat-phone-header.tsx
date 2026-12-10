import { UI_COPY } from "@milagre/shared/model-copy";
import { router } from "expo-router";
import { Platform, Text, View } from "react-native";
import {
  Cancel01Icon,
  File01Icon,
  FileDiffIcon,
  Folder01Icon,
  GitPullRequestIcon,
  Globe02Icon,
  LaptopIcon,
  Link01Icon,
  MoreHorizontalIcon,
  PaintBoardIcon,
  Pulse01Icon,
  RepeatIcon,
  Undo02Icon,
  UserMultipleIcon,
} from "./icon-data";
import { OPEN_ARTIFACT, OPEN_PARADISE } from "./artifact-pages";
import { OPEN_BROWSER, OPEN_TABS, phoneMenu, railMenuItems, type Slot, type Slots } from "./chat-header-slots";

export { OPEN_BROWSER, OPEN_TABS, chatHeaderSlots, chatInfoSection } from "./chat-header-slots";
import { lineHeight, space, type } from "./design-tokens";
import { Icon, type IconData } from "./icons";
import { HeaderAction, HeaderActionGroup } from "./primitives/header-action-group";
import { useTheme } from "./theme";
import { PullDown, type MenuSection } from "./ui";
import { TabCountAction, type Where } from "./workspace-tabs-panel";

/** The phone's own header, not the iPad's or a split pane's. */
export function isPhoneHeader(widthClass: string, paired: boolean) {
  return !paired && widthClass === "compact" && !(Platform.OS === "ios" && Platform.isPad);
}

const SLOT_ICONS: Record<Exclude<Slot, typeof OPEN_TABS>, IconData> = {
  pr: GitPullRequestIcon,
  [OPEN_PARADISE]: PaintBoardIcon,
  [OPEN_ARTIFACT]: File01Icon,
  [OPEN_BROWSER]: Globe02Icon,
};

const RAIL_ITEM_ICONS: Record<string, IconData> = {
  changes: FileDiffIcon,
  agents: UserMultipleIcon,
  routine: RepeatIcon,
  heartbeat: Pulse01Icon,
  linear: Link01Icon,
  undo: Undo02Icon,
  checkpoints: Undo02Icon,
};

const railItemIcon = (item: MenuSection["items"][number]) =>
  (item.systemImage === "waveform.path.ecg" ? RAIL_ITEM_ICONS.heartbeat : RAIL_ITEM_ICONS[item.id]) ?? MoreHorizontalIcon;

/** The header's action capsule, drawn in the Chat's own render so its buttons and ⋯ menu are part of the Chat tree. */
export function chatHeaderActions({
  slots,
  pr,
  pages,
  browser,
  tabs,
  tabCount,
  menu,
  onSelect,
  closeToAngelo,
}: {
  slots: Slots;
  pr: { number: number } | null | undefined;
  pages: MenuSection["items"];
  browser: { accessibilityLabel: string } | null;
  tabs: Where | null;
  tabCount: number;
  menu: MenuSection[];
  onSelect: (id: string) => void;
  closeToAngelo?: boolean;
}) {
  const buttons = railMenuItems(menu, slots);
  const label = (slot: Slot) =>
    slot === "pr"
      ? `Pull request #${pr?.number}`
      : slot === OPEN_BROWSER
        ? (browser?.accessibilityLabel ?? "Browser")
        : (pages.find((page) => page.id === slot)?.title ?? slot);
  return (
    <HeaderActionGroup>
      {slots.shown.map((slot) =>
        slot === OPEN_TABS ? (
          tabs && <TabCountAction key={slot} where={tabs} onPress={() => onSelect(OPEN_TABS)} />
        ) : (
          <HeaderAction key={slot} label={label(slot)} icon={SLOT_ICONS[slot]} iconSize={slot === "pr" ? 24 : 20} onPress={() => onSelect(slot)} />
        ),
      )}
      {buttons.map((item) => (
        <HeaderAction
          key={item.id}
          label={item.subtitle ? `${item.title}, ${item.subtitle}` : item.title}
          icon={railItemIcon(item)}
          disabled={item.disabled}
          onPress={() => onSelect(item.id)}
        />
      ))}
      <PullDown label={UI_COPY.chatActions} sections={phoneMenu(menu, slots, { pr: pr?.number ?? null, tabs: tabCount }, buttons)} onSelect={onSelect}>
        <HeaderAction label={UI_COPY.chatActions} icon={MoreHorizontalIcon} />
      </PullDown>
      {closeToAngelo && <HeaderAction label="Close Chat" icon={Cancel01Icon} onPress={() => router.back()} />}
    </HeaderActionGroup>
  );
}

/** The phone title's second line: the Project and the computer it runs on. */
export function ChatHeaderPlace({ project, computer }: { project: string; computer: string | undefined }) {
  const { colors } = useTheme();
  const text = { color: colors.ink2, fontSize: type.caption1, lineHeight: lineHeight.caption1, flexShrink: 1 } as const;
  return (
    <View
      accessible
      accessibilityLabel={computer ? `${project} on ${computer}` : project}
      style={{ flexDirection: "row", alignItems: "center", gap: space.xs, maxWidth: "100%" }}
    >
      <Icon icon={Folder01Icon} tone="ink3" size={12} />
      <Text numberOfLines={1} style={text}>
        {project}
      </Text>
      {!!computer && (
        <>
          <Text style={[text, { color: colors.ink3, flexShrink: 0 }]}>·</Text>
          <Icon icon={LaptopIcon} tone="ink3" size={12} />
          <Text numberOfLines={1} style={text}>
            {computer}
          </Text>
        </>
      )}
    </View>
  );
}
