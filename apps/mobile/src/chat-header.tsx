import { UI_COPY } from "@milagre/shared/model-copy";
import { useCallback, useMemo, type ReactNode } from "react";
import { Platform, Text, View } from "react-native";
import { Stack, router } from "expo-router";
import { ArrowLeft01Icon, Cancel01Icon, SidebarLeftIcon, UnfoldMoreIcon } from "./icon-data";
import { isChatInfoItem } from "./chat-header-slots";
import { lineHeight, type } from "./design-tokens";
import { Icon } from "./icons";
import { issueChipLabel, type LinearIssue } from "@milagre/shared/linear";
import { useSession } from "./session";
import { useFrame } from "./safe-frame";
import { RailNavButton, useRailItems, useRailTaken } from "./side-rail";
import { RAIL_NAVIGATION } from "./rail-store";
import { HeaderAction, HeaderActionGroup } from "./primitives/header-action-group";
import { useSplit } from "./split-context";
import { CARD_MARGIN, DOCK_GUTTER, chatAreaWidth, clampPanelWidth } from "./split-width";
import { usePanelWidth } from "./panel-width";
import { useRightPanelScreen } from "./side-panels";
import { GlassIconButton, HeaderButton, PullDown, type MenuSection } from "./ui";
import { familyMenu } from "./subchat-family";
import { HeaderSlot, useHeaderSlot, type HeaderSlotStore } from "./header-slot";

const HEADER_EDGE = 16;
const HEADER_BUTTON = 44;
const HEADER_BUTTON_PITCH = 44;
const HEADER_GAP = 12;
const HEADER_TITLE_MAX = 230;
function headerTitleWidth(screenWidth: number, actionCount: number, max = HEADER_TITLE_MAX) {
  const left = HEADER_EDGE + HEADER_BUTTON + HEADER_GAP;
  const right = HEADER_EDGE + (HEADER_BUTTON + (actionCount - 1) * HEADER_BUTTON_PITCH) + HEADER_GAP;
  return Math.max(0, Math.min(max, screenWidth - left - right));
}

/** The room the iPad's Workspace tabs get in the header: everything between the sidebar button and the actions. */
export function useHeaderStripWidth(actionCount: number) {
  const shown = useRailTaken() ? 0 : actionCount;
  const left = HEADER_EDGE + HEADER_BUTTON + HEADER_GAP;
  const right = HEADER_EDGE + HEADER_BUTTON + (shown - 1) * HEADER_BUTTON_PITCH + HEADER_GAP;
  return Math.max(0, useChatWidth() - left - right);
}

/** The Chat's own width: the window less the pinned sidebar and the right panel docked beside it. */
function useChatWidth() {
  const { width } = useFrame();
  const { pinned } = useSplit();
  const panel = clampPanelWidth(width, usePanelWidth());
  const docked = useRightPanelScreen().shown;
  return chatAreaWidth(width, pinned) - (docked ? DOCK_GUTTER + panel + CARD_MARGIN : 0);
}

/** The header's title; `leading` fills the room between the sidebar button and the actions and starts at its left edge. */
export function HeaderTitleBox({ actionCount, leading = false, children }: { actionCount: number; leading?: boolean; children: ReactNode }) {
  const chatWidth = useChatWidth();
  const shown = useRailTaken() ? 0 : actionCount;
  if (leading) return <View style={{ alignItems: "flex-start", width: headerTitleWidth(chatWidth, shown, Infinity) }}>{children}</View>;
  return <View style={{ alignItems: "center", width: "100%", maxWidth: headerTitleWidth(chatWidth, shown) }}>{children}</View>;
}

function chatScreenOptions(title: string, starting: boolean, slot: HeaderSlotStore) {
  return {
    title: starting ? "" : title,
    headerTitle: () => (starting ? null : <HeaderSlot slot={slot} />),
    headerShown: true,
    headerBackVisible: false,
    gestureEnabled: false,
  };
}
export function ChatStackOptions({ title, starting, header }: { title: string; starting: boolean; header: ReactNode }) {
  const slot = useHeaderSlot(header);
  const options = useMemo(() => chatScreenOptions(title, starting, slot), [title, starting, slot]);
  return <Stack.Screen options={options} />;
}

export function HiddenHeaderOptions({ title }: { title: string }) {
  const options = useMemo(() => ({ title, headerShown: false, headerBackVisible: false, gestureEnabled: false }), [title]);
  return <Stack.Screen options={options} />;
}

export function chatStackHeader({
  pane,
  title,
  starting,
  header,
  sidebar,
  closeToAngelo,
  shape,
  actions,
}: {
  pane: "single" | "primary" | "secondary";
  title: string;
  starting: boolean;
  header: ReactNode;
  sidebar: ReactNode;
  closeToAngelo: boolean;
  shape: string;
  actions: ReactNode;
}) {
  if (pane === "secondary") return null;
  if (pane === "primary") return <HiddenHeaderOptions title={title} />;
  return (
    <>
      <ChatStackOptions title={title} starting={starting} header={header} />
      {!closeToAngelo && sidebar}
      <ChatToolbar shape={shape}>{actions}</ChatToolbar>
    </>
  );
}

/** The Chat's actions: in the native header's right toolbar, or down the side rail where the window has one. */
export function ChatToolbar({ shape, children }: { shape: string; children: ReactNode }) {
  const slot = useHeaderSlot(children);
  const onRail = useRailItems(useMemo(() => <HeaderSlot slot={slot} />, [slot]));
  const items = useMemo(
    () => (
      <Stack.Toolbar.View key={shape} hidesSharedBackground>
        <HeaderSlot slot={slot} />
      </Stack.Toolbar.View>
    ),
    [shape, slot],
  );
  return onRail ? null : <Stack.Toolbar placement="right">{items}</Stack.Toolbar>;
}

const NO_SECTIONS: MenuSection[] = [];

function FamilyTitleMenu({
  sessions,
  chatKey,
  members,
  routines,
  routinesOn,
  now,
  canOpenBeside,
  label,
  title,
  lead = NO_SECTIONS,
  onSelect,
  children,
}: {
  sessions: Parameters<typeof familyMenu>[0]["sessions"];
  chatKey: string;
  members: readonly string[];
  routines: Parameters<typeof familyMenu>[0]["routines"];
  routinesOn: boolean;
  now: number;
  canOpenBeside: boolean;
  label: string;
  title: string;
  lead?: MenuSection[];
  onSelect: (id: string) => void;
  children: ReactNode;
}) {
  const runs = useSession().snapshot?.runs.runs;
  const sectionsKey = JSON.stringify(familyMenu({ sessions, key: chatKey, children: members, routines, routinesOn, runs, now, canOpenBeside }));
  const leadKey = JSON.stringify(lead);
  const sections = useMemo(() => [...(JSON.parse(leadKey) as MenuSection[]), ...(JSON.parse(sectionsKey) as MenuSection[])], [leadKey, sectionsKey]);
  return (
    <PullDown label={label} title={title} sections={sections} onSelect={onSelect} style={{ maxWidth: "100%" }}>
      {children}
    </PullDown>
  );
}

type FamilyProps = Omit<Parameters<typeof FamilyTitleMenu>[0], "label" | "title" | "lead" | "onSelect" | "children">;

/** The Chat's title: it opens the Chat info (on the phone) and the Subchat family, when there is either. */
export function chatHeaderTitle({
  title,
  family,
  info,
  colors,
  onInfo,
  onFamily,
}: {
  title: string;
  family: FamilyProps | null;
  info: MenuSection[];
  colors: { ink: string };
  onInfo: (id: string) => void;
  onFamily: (id: string) => void;
}) {
  const row = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, maxWidth: "100%" }}>
      <Text
        numberOfLines={1}
        ellipsizeMode="tail"
        style={{ color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: "600", flexShrink: 1 }}
      >
        {title}
      </Text>
      {family && <Icon icon={UnfoldMoreIcon} tone="ink3" size={12} />}
    </View>
  );
  if (family) {
    const count = family.members.length;
    return (
      <FamilyTitleMenu
        {...family}
        label={`${title}, ${count} Subchat${count === 1 ? "" : "s"} in this family`}
        title={title}
        lead={info}
        onSelect={(id) => (isChatInfoItem(id) ? onInfo(id) : onFamily(id))}
      >
        {row}
      </FamilyTitleMenu>
    );
  }
  if (!info.length) return row;
  return (
    <PullDown label={`${title}, Chat info`} title={title} sections={info} onSelect={onInfo} style={{ maxWidth: "100%" }}>
      {row}
    </PullDown>
  );
}

function SidebarToolbar({ onOpenNavigation }: { onOpenNavigation: (side: "left") => void }) {
  const { dockable, pinned, toggle } = useSplit();
  const label = dockable ? (pinned ? "Hide sidebar" : "Show sidebar") : "Open navigation";
  const press = useCallback(() => (dockable ? toggle() : onOpenNavigation("left")), [dockable, toggle, onOpenNavigation]);
  // Stack.Toolbar.Button takes SF Symbols only on iOS; Android needs a React child. The same children keep the toolbar's
  // options from being published again on every Chat render.
  const items = useMemo(
    () =>
      Platform.OS === "ios" ? (
        <Stack.Toolbar.Button icon="sidebar.leading" accessibilityLabel={label} onPress={press} />
      ) : (
        <Stack.Toolbar.View>
          <HeaderButton label={label} icon={SidebarLeftIcon} onPress={press} />
        </Stack.Toolbar.View>
      ),
    [label, press],
  );
  const rail = useMemo(
    () => (
      <HeaderActionGroup>
        <HeaderAction label={label} icon={SidebarLeftIcon} onPress={press} />
      </HeaderActionGroup>
    ),
    [label, press],
  );
  return useRailItems(rail, RAIL_NAVIGATION) ? null : <Stack.Toolbar placement="left">{items}</Stack.Toolbar>;
}

/** A Chat opened from another screen, such as the Orchestrator, goes back there; any other Chat opens the sidebar. */
export function ChatLeftToolbar({ back, onOpenNavigation }: { back?: string; onOpenNavigation: (side: "left") => void }) {
  if (back === "angelo")
    return (
      <ChatToolbar shape="close">
        <HeaderActionGroup>
          <HeaderAction label="Close Chat" icon={Cancel01Icon} onPress={() => router.back()} />
        </HeaderActionGroup>
      </ChatToolbar>
    );
  return back ? <BackToolbar /> : <SidebarToolbar onOpenNavigation={onOpenNavigation} />;
}

function BackToolbar() {
  const items = useMemo(
    () =>
      Platform.OS === "ios" ? (
        <Stack.Toolbar.Button icon="chevron.left" accessibilityLabel="Back" onPress={() => router.back()} />
      ) : (
        <Stack.Toolbar.View>
          <HeaderButton label="Back" icon={ArrowLeft01Icon} onPress={() => router.back()} />
        </Stack.Toolbar.View>
      ),
    [],
  );
  const back = useCallback(() => router.back(), []);
  const rail = useMemo(() => <RailNavButton kind="back" onPress={back} />, [back]);
  return useRailItems(rail, RAIL_NAVIGATION) ? null : <Stack.Toolbar placement="left">{items}</Stack.Toolbar>;
}

function SidebarButton() {
  const { pinned, toggle } = useSplit();
  return <GlassIconButton label={pinned ? "Hide sidebar" : "Show sidebar"} systemImage="sidebar.leading" icon={SidebarLeftIcon} onPress={toggle} />;
}

/** The header of a Chat paired beside another: the sidebar button on the first, the title, the actions and Close. */
export function PaneHeader({
  top,
  secondary,
  title,
  actions,
  onClose,
}: {
  top: number;
  secondary: boolean;
  title: ReactNode;
  actions: ReactNode;
  onClose: () => void;
}) {
  return (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", top, left: 0, right: 0, height: 56, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12 }}
    >
      {!secondary && <SidebarButton />}
      <View pointerEvents="box-none" style={{ flex: 1, minWidth: 0, alignItems: "center" }}>
        {title}
      </View>
      {actions}
      <GlassIconButton label="Close Chat" systemImage="xmark" icon={Cancel01Icon} onPress={onClose} />
    </View>
  );
}

export function chatPaneMenu({
  chatsHomeOpen,
  diff,
  chat,
  run,
  ownRoutine,
  ownHeartbeat,
  linearIssue,
  linkHint,
  agents,
  busy,
  canLink,
  storedIssue,
  pages = [],
}: {
  chatsHomeOpen: boolean;
  diff: { added: number; removed: number } | null | undefined;
  chat: { readOnlyReason?: unknown; archived?: unknown; done_at?: unknown } | null | undefined;
  run: unknown;
  ownRoutine: unknown;
  ownHeartbeat: unknown;
  linearIssue: LinearIssue | null | undefined;
  linkHint: string | null | undefined;
  agents: readonly unknown[];
  busy: boolean;
  canLink: boolean;
  storedIssue: unknown;
  /** Paradise and the HTML page, when the Chat has them. */
  pages?: MenuSection["items"];
}): MenuSection[] {
  return [
    {
      items: [
        ...(chatsHomeOpen
          ? []
          : [
              { id: "changes", title: "View changes", systemImage: "doc.text.magnifyingglass", subtitle: diff ? `+${diff.added} −${diff.removed}` : undefined },
            ]),
        ...pages,
        ...(chat
          ? [
              {
                id: chat.readOnlyReason ? "checkpoints" : "undo",
                title: chat.readOnlyReason ? "View checkpoints" : "Undo changes",
                systemImage: "arrow.uturn.backward",
                disabled: !!run,
              },
            ]
          : []),
        ...(ownRoutine ? [{ id: "routine", title: ownHeartbeat ? "Heartbeat" : "Routine", systemImage: ownHeartbeat ? "waveform.path.ecg" : "repeat" }] : []),
        ...(linearIssue ? [{ id: "linear", title: issueChipLabel(linearIssue), systemImage: "link" }] : []),
        ...(linkHint ? [{ id: "link-hint", title: linkHint, systemImage: "info.circle", disabled: true }] : []),
        ...(agents.length > 0 ? [{ id: "agents", title: "Subagents", systemImage: "person.2", subtitle: String(agents.length) }] : []),
      ],
    },
    ...(chat
      ? [
          {
            items: [
              ...(chat.readOnlyReason || chat.archived
                ? []
                : [
                    { id: "new-subchat", title: "New Subchat", systemImage: "plus.bubble" },
                    { id: "ask-advisor", title: "Ask an advisor", systemImage: "lightbulb" },
                  ]),
              { id: "rename", title: "Rename", systemImage: "pencil" },
              { id: "fork", title: UI_COPY.forkChat, systemImage: "arrow.triangle.branch", disabled: busy },
              { id: "reload", title: "Reload chat", systemImage: "arrow.clockwise", disabled: busy },
              { id: "report-bug", title: UI_COPY.reportMilagreBug, systemImage: "ladybug" },
              ...(canLink
                ? [
                    {
                      id: storedIssue ? "unlink-issue" : "link-issue",
                      title: storedIssue ? "Unlink issue" : "Link issue…",
                      systemImage: "link",
                      disabled: busy,
                    },
                  ]
                : []),
              ...(chat.archived
                ? []
                : [
                    chat.done_at
                      ? { id: "reopen", title: "Reopen", systemImage: "arrow.uturn.backward" }
                      : { id: "done", title: "Mark Done", systemImage: "checkmark.circle" },
                  ]),
              {
                id: "archive",
                title: chat.archived ? "Restore" : "Delete",
                systemImage: chat.archived ? "tray.and.arrow.up" : "trash",
                destructive: !chat.archived,
                disabled: busy,
              },
            ],
          },
        ]
      : []),
  ];
}
