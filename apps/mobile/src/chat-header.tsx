import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, type ComponentProps, type ReactNode } from "react";
import { UI_COPY } from "@milagre/shared/model-copy";
import { Platform, Text, View } from "react-native";
import { Stack, router } from "expo-router";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import ELLIPSIS_ICON from "../assets/header-icons/ellipsis.png";
import { ArrowLeft01Icon, ArrowLeft02Icon, Cancel01Icon, UnfoldMoreIcon } from "./icon-data";
import { isChatInfoItem } from "./chat-header-slots";
import { lineHeight, type } from "./design-tokens";
import { Icon } from "./icons";
import { issueChipLabel, type LinearIssue } from "@milagre/shared/linear";
import { useSession } from "./session";
import { useFrame, useSideColumn } from "./safe-frame";
import { HeaderAction, HeaderActionGroup } from "./primitives/header-action-group";
import { backToList } from "./tab-navigation";
import { CARD_MARGIN, DOCK_GUTTER, barInTopStrip, chatBarBottom, clampPanelWidth } from "./split-width";
import { usePanelWidth } from "./panel-width";
import { useRightPanelScreen } from "./side-panels";
import { GlassIconButton, HeaderButton, PullDown, type MenuSection } from "./ui";
import { familyMenu } from "./subchat-family";
import { useColumnFoot } from "./column-foot";
import { HeaderSlot, useHeaderSlot, type HeaderSlotStore } from "./header-slot";
import type { ChatToolbarModel } from "./chat-phone-header";
import { toolbarMenuSections } from "./toolbar-menu";

const HEADER_EDGE = 16;
const HEADER_BUTTON = 44;
const HEADER_BUTTON_PITCH = 44;
const HEADER_GAP = 12;
const HEADER_TITLE_MAX = 230;
/** In the top strip iOS draws the buttons as one glass capsule, wider apart than in a bar, beside the clock and battery. */
const STRIP_BUTTON_PITCH = 52;
const STRIP_STATUS = 140;
/**
 * The room the header's buttons take each side of the title: none where they stand in the window's side column. In the
 * top strip Back keeps the left edge, as in a bar, and the actions stand beside the clock and battery.
 */
function headerButtonRoom(actionCount: number, rail: Rail) {
  if (rail === "column") return { left: HEADER_EDGE, right: HEADER_EDGE };
  const left = HEADER_EDGE + HEADER_BUTTON + HEADER_GAP;
  if (rail === "strip") return { left, right: actionCount * STRIP_BUTTON_PITCH + HEADER_GAP + STRIP_STATUS };
  return {
    left,
    right: HEADER_EDGE + HEADER_BUTTON + (actionCount - 1) * HEADER_BUTTON_PITCH + HEADER_GAP,
  };
}
function headerTitleWidth(screenWidth: number, actionCount: number, rail: Rail, max = HEADER_TITLE_MAX) {
  const { left, right } = headerButtonRoom(actionCount, rail);
  return Math.max(0, Math.min(max, screenWidth - left - right));
}

/** The widest a title may be in a screen's own bar with `actionCount` buttons on its right, wherever iOS stands that bar. */
export function useBarTitleWidth(actionCount: number) {
  return headerTitleWidth(useChatWidth(), actionCount, useRail());
}

/** The room the Workspace tabs get in the header: everything between its left button and the actions, wherever iOS stands that bar. */
export function useHeaderStripWidth(actionCount: number) {
  const { left, right } = headerButtonRoom(actionCount, useTitleRail());
  return Math.max(0, useChatWidth() - left - right);
}

/**
 * Where iOS stands the Chat's bar: in the iPhone Duo's sensor column, in the strip along the top of its upright inner
 * panel, or (null) in a bar of its own under the status bar.
 */
type Rail = "column" | "strip" | null;
function useRail(): Rail {
  const column = useSideColumn();
  const strip = useBarInTopStrip();
  return column ? "column" : strip ? "strip" : null;
}

/** The screen's rail, for the title: the bar renders it in its own tree, which has no header height to read. */
const RailContext = createContext<Rail | undefined>(undefined);
function useTitleRail(): Rail {
  const column = useSideColumn();
  return useContext(RailContext) ?? (column ? "column" : null);
}

/** Whether the Chat's bar stands inside the top safe area, beside the clock, so the screen keeps no room under it for the bar. */
function useBarInTopStrip() {
  const { top } = useSafeAreaInsets();
  const header = useContext(HeaderHeightContext) ?? 0;
  return Platform.OS === "ios" && barInTopStrip(top, header);
}

/** The window's safe-area insets and where the Chat's bar ends, which its content, fade and toasts clear. */
export function useChatInsets() {
  const insets = useSafeAreaInsets();
  const header = useContext(HeaderHeightContext) ?? 0;
  const column = useSideColumn();
  return { ...insets, barBottom: chatBarBottom({ top: insets.top, header, column: Platform.OS === "ios" && column, strip: useBarInTopStrip() }) };
}

/**
 * Whether a Chat's actions stand in the side column (a paired pane draws its own header across the pane instead), and
 * whether they end with Close to Angelo: in the column, Close stays at its head and the actions go to its foot.
 */
export function useColumnActions(paired: boolean, back: unknown) {
  const column = useSideColumn() && !paired;
  return { column, closeToAngelo: !paired && back === "angelo" && !column };
}

/** The Chat's own width: the window less the right panel docked beside it. */
function useChatWidth() {
  const { width } = useFrame();
  const panel = clampPanelWidth(width, usePanelWidth());
  const docked = useRightPanelScreen().shown;
  return width - (docked ? DOCK_GUTTER + panel + CARD_MARGIN : 0);
}

/**
 * The header's title; `leading` fills the room between the sidebar button and the actions and starts at its left edge,
 * or the whole top row where the buttons stand in a side column.
 */
export function HeaderTitleBox({ actionCount, leading = false, children }: { actionCount: number; leading?: boolean; children: ReactNode }) {
  const chatWidth = useChatWidth();
  const rail = useTitleRail();
  if (leading) return <View style={{ alignItems: "flex-start", width: headerTitleWidth(chatWidth, actionCount, rail, Infinity) }}>{children}</View>;
  return <View style={{ alignItems: "center", width: "100%", maxWidth: headerTitleWidth(chatWidth, actionCount, rail) }}>{children}</View>;
}

/**
 * Where the window's bars stand in a side column, the header spans the window and the right panel docks over its end:
 * the title keeps to the Chat's part, left of the panel.
 */
function ChatTitleFrame({ children }: { children: ReactNode }) {
  const chatWidth = useChatWidth();
  const { width } = useFrame();
  const over = useSideColumn() ? width - chatWidth : 0;
  return <View style={over ? { alignItems: "flex-start", paddingRight: over } : undefined}>{children}</View>;
}

function chatScreenOptions(title: string, starting: boolean, slot: HeaderSlotStore, hidden: boolean) {
  return {
    title: starting ? "" : title,
    headerTitle: () => (starting ? null : <HeaderSlot slot={slot} />),
    headerShown: !hidden,
    headerBackVisible: false,
  };
}
function ChatStackOptions({ title, starting, header, hidden }: { title: string; starting: boolean; header: ReactNode; hidden: boolean }) {
  const rail = useRail();
  const slot = useHeaderSlot(
    <RailContext value={rail}>
      <ChatTitleFrame>{header}</ChatTitleFrame>
    </RailContext>,
  );
  const options = useMemo(() => chatScreenOptions(title, starting, slot, hidden), [title, starting, slot, hidden]);
  return <Stack.Screen options={options} />;
}

function HiddenHeaderOptions({ title }: { title: string }) {
  const options = useMemo(() => ({ title, headerShown: false, headerBackVisible: false }), [title]);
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
  toolbar,
  onSelect,
  hidden = false,
}: {
  pane: "single" | "primary" | "secondary";
  title: string;
  starting: boolean;
  header: ReactNode;
  sidebar: ReactNode;
  closeToAngelo: boolean;
  shape: string;
  actions: ReactNode;
  /** The same actions as native bar buttons and menu, which iOS draws in place of `actions` when there is no side rail. */
  toolbar: ChatToolbarModel;
  onSelect: (id: string) => void;
  /**
   * The phone hides its bar while the transcript scrolls down (`useHeaderAutoHide`). iOS's toolbar items put
   * `headerShown: true` back over the screen's options, so the hidden bar is a `Stack.Header` mounted after them.
   */
  hidden?: boolean;
}) {
  if (pane === "secondary") return null;
  if (pane === "primary") return <HiddenHeaderOptions title={title} />;
  return (
    <>
      <ChatStackOptions title={title} starting={starting} header={header} hidden={hidden} />
      {!closeToAngelo && sidebar}
      <ChatToolbar shape={shape} toolbar={toolbar} onSelect={onSelect}>
        {actions}
      </ChatToolbar>
      {hidden && <Stack.Header hidden />}
    </>
  );
}

function ColumnFoot({ children }: { children: ReactNode }) {
  useColumnFoot(children);
  return null;
}

/**
 * The Chat's actions: native bar buttons on iOS, React ones in the header elsewhere, and down the side column's foot.
 * In the iPhone Duo's top strip iOS gives each native button its own circle, so the strip draws the React capsule too.
 */
function ChatToolbar({
  shape,
  toolbar,
  onSelect,
  head = false,
  children,
}: {
  shape: string;
  toolbar?: ChatToolbarModel;
  onSelect?: (id: string) => void;
  /** Stays at the side column's head with Back, as Close does, instead of joining the actions at its foot. */
  head?: boolean;
  children: ReactNode;
}) {
  const rail = useRail();
  const column = rail === "column" && !head;
  const slot = useHeaderSlot(children);
  const latest = useRef(onSelect);
  useLayoutEffect(() => {
    latest.current = onSelect;
  });
  const select = useCallback((id: string) => latest.current?.(id), []);
  const native = Platform.OS === "ios" && toolbar && rail !== "strip" ? JSON.stringify(toolbar) : null;
  const items = useMemo(
    () =>
      native ? (
        // oxlint-disable-next-line react/refs -- `select` reads the ref only when a button is pressed, never during render
        nativeToolbarItems(JSON.parse(native) as ChatToolbarModel, select)
      ) : (
        <Stack.Toolbar.View key={shape} hidesSharedBackground>
          <HeaderSlot slot={slot} />
        </Stack.Toolbar.View>
      ),
    [native, shape, slot, select],
  );
  if (column) return <ColumnFoot>{children}</ColumnFoot>;
  return <Stack.Toolbar placement="right">{items}</Stack.Toolbar>;
}

type ToolbarIcon = ComponentProps<typeof Stack.Toolbar.Button>["icon"];
const MAX_COUNT_SYMBOL = 50;

const countSymbol = (count: number) => (count >= 1 && count <= MAX_COUNT_SYMBOL ? `${count}.square` : "square.on.square");

function nativeToolbarItems(model: ChatToolbarModel, select: (id: string) => void) {
  if (Platform.OS !== "ios") return [];
  return [
    ...model.buttons.map((button) => (
      <Stack.Toolbar.Button
        key={button.id}
        icon={("count" in button ? countSymbol(button.count) : button.icon) as ToolbarIcon}
        iconRenderingMode="template"
        accessibilityLabel={button.label}
        onPress={() => select(button.id)}
      />
    )),
    ...(model.more.length
      ? [
          <Stack.Toolbar.Menu key="more" icon={ELLIPSIS_ICON} iconRenderingMode="template" accessibilityLabel={UI_COPY.chatActions}>
            {toolbarMenuSections(model.more, select)}
          </Stack.Toolbar.Menu>,
        ]
      : []),
    ...(model.close ? [<Stack.Toolbar.Button key="close" icon="xmark" accessibilityLabel="Close Chat" onPress={() => router.back()} />] : []),
  ];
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

/**
 * A Chat opened from the Orchestrator closes back to it; any other Chat goes back to the page under it, the Chats list.
 */
export function ChatLeftToolbar({ back }: { back?: string }) {
  if (back === "angelo")
    return (
      <ChatToolbar shape="close" head>
        <HeaderActionGroup>
          <HeaderAction label="Close Chat" icon={Cancel01Icon} onPress={() => router.back()} />
        </HeaderActionGroup>
      </ChatToolbar>
    );
  return <BackToolbar />;
}

function BackToolbar() {
  const items = useMemo(
    () =>
      Platform.OS === "ios" ? (
        <Stack.Toolbar.Button icon="chevron.left" accessibilityLabel="Back" onPress={backToList} />
      ) : (
        <Stack.Toolbar.View>
          <HeaderButton label="Back" icon={ArrowLeft02Icon} onPress={backToList} />
        </Stack.Toolbar.View>
      ),
    [],
  );
  return <Stack.Toolbar placement="left">{items}</Stack.Toolbar>;
}

/** The header of a Chat paired beside another: Back on the first, the title, the actions and Close. */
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
      {!secondary && <GlassIconButton label="Back" systemImage="chevron.left" icon={ArrowLeft01Icon} onPress={backToList} />}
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
  chat: { readOnlyReason?: string | null; archived?: boolean | number | null } | null | undefined;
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
              { id: "reload", title: "Reload chat", systemImage: "arrow.clockwise", disabled: busy },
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
            ],
          },
        ]
      : []),
  ];
}
