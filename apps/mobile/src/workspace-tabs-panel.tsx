import { useEffect, useMemo, useRef } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import {
  BubbleChatIcon,
  Cancel01Icon,
  ComputerTerminal01Icon,
  CornerDownRightIcon,
  FileDiffIcon,
  GitPullRequestIcon,
  Globe02Icon,
  GridViewIcon,
  LayoutTwoColumnIcon,
  PaintBoardIcon,
  PlusSignIcon,
} from "./icon-data";
import { chatTitle, isHiddenRunChat, isHiddenTaskChat } from "@milagre/shared/chats";
import type { OpenProject } from "./client";
import {
  chatCloseAction,
  closeOtherTabs,
  closeTab,
  keepListedChats,
  MAIN_CHAT_CLOSE_TITLE,
  mainChatCloseMessage,
  moveTab,
  NEW_TAB_LABEL,
  newChatTabLabel,
  newTab,
  openTab,
  RUNNING_CHAT_CLOSE_TITLE,
  runningChatCloseMessage,
  selectTab,
  subchatAnchor,
  tabId,
  tabStripShown,
  withLoneChatTabs,
  type OpenTab,
  type WorkspaceTab,
  type TabPlace,
} from "@milagre/shared/workspace-tabs";
import { OPEN_ARTIFACT, OPEN_PARADISE } from "./artifact-pages";
import { useArtifactShortcuts } from "./chat-artifact-shortcuts";
import { closeTabIntoDone } from "./chat-done";
import { useHeaderStripWidth } from "./chat-header";
import type { ChatTab, DesignsTab } from "./panel-tabs";
import { panelWorktree } from "./project-surfaces";
import { rightDocks } from "./split-width";
import { useSplitLayout } from "./split-context";
import { useFrame } from "./safe-frame";
import { confirm } from "./confirm-store";
import { chrome, lineHeight, radius, space, type } from "./design-tokens";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, type IconData } from "./icons";
import { chatMark } from "./indicators";
import { useSession } from "./session";
import { ChatMarkIcon } from "./status-indicators";
import { useTheme } from "./theme";
import { GlassIconButton, Group, IconButton, PullDown, pressStyle, tap, type MenuSection } from "./ui";
import {
  TAB_SWITCH,
  inScope,
  LINK_TABS,
  PHONE_PAGES,
  PHONE_TERMINALS,
  scopeKey,
  scopeWorktree,
  withChangesTab,
  tabsAt,
  tabScope,
  type TabScope,
} from "./workspace-tabs-kinds";
import { PhoneTabGrid } from "./phone-workspace-tabs";
import { tabSet, updateTabSet, useTabSet, useWorkspaceTabs } from "./workspace-tabs-store";

export type Where = { hostId: string; projectPath: string; worktreeId: TabScope };
type PanelId = "changes" | "pr";
/** What the iPad Chat opens in place of a phone sheet: a page in the right panel docked beside it, its docked Terminal, a panel tab. */
/** `beside`: what of the Chat shows docked beside it (the browser in the panel, the terminal under it), so their tabs in the strip read as shown. */
export type TabActions = {
  openInPanel?: ((tab: ChatTab) => void) | null;
  terminal?: () => void;
  panel?: (id: PanelId) => void;
  beside?: { browser: boolean; terminal: boolean };
};

/**
 * On an iPad the Chat's browser in the panel is a Workspace tab, as on the computer: opening it from anywhere keeps its
 * tab in the header strip, which then owns it.
 */
export function useStripPanel(openInPanel: ((tab: ChatTab) => void) | null, where: Where | null) {
  const hostId = where?.hostId;
  const projectPath = where?.projectPath;
  const worktreeId = where?.worktreeId;
  return useMemo(() => {
    if (!openInPanel || hostId === undefined || projectPath === undefined || worktreeId === undefined) return openInPanel;
    const workspace = phoneWorkspace({ hostId, projectPath, worktreeId });
    return (tab: ChatTab) => {
      if (tab.kind !== "browser") return openInPanel(tab);
      const chatId = Number(tab.target.chatId.split("#").pop());
      if (Number.isInteger(chatId))
        updateTabSet(workspace, (current) => openTab(current, { kind: "browser", chatId, pageId: PHONE_PAGES }, { focus: false, unread: false }));
      openInPanel({ kind: "browser", target: { ...tab.target, inStrip: true } });
    };
  }, [openInPanel, hostId, projectPath, worktreeId]);
}
type Panels = { changes: boolean; pr?: number };

const placeOf = (where: Where): TabPlace => (where.worktreeId === LINK_TABS ? "link" : "worktree");

export const phoneWorkspace = (where: Where) => `${where.hostId}|${scopeKey(where.projectPath, where.worktreeId)}`;

export function useWorkspaceTabSync(host: string, project: OpenProject | undefined, params: { id?: string; worktreeId?: string }, phone: boolean) {
  const [enabled] = useWorkspaceTabs();
  const chatId = params.id ? Number(params.id) : undefined;
  const where = enabled ? tabsAt(host, project, chatId, params.worktreeId) : null;
  const sessions = project?.state.sessions;
  const set = useTabSet(where ? phoneWorkspace(where) : null);
  const hostId = where?.hostId;
  const projectPath = where?.projectPath;
  const worktreeId = where?.worktreeId;
  const canShowChanges = phone && panelWorktree(project, chatId === undefined ? undefined : sessions?.[chatId]?.worktree_id) !== undefined;
  const arrived = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!enabled || hostId === undefined || projectPath === undefined || worktreeId === undefined || !sessions) return;
    const parentOf = (id: number) => sessions[id]?.parent;
    const key = phoneWorkspace({ hostId, projectPath, worktreeId });
    updateTabSet(key, (current) => {
      const members = Object.values(sessions).filter((session) => !session.archived && inScope(session, worktreeId));
      let next = keepListedChats(current, (id) => members.some((member) => member.id === id && (!member.done_at || id === chatId)));
      next = withLoneChatTabs(next, members, (id) => !isHiddenRunChat(sessions[id]!, false) && !isHiddenTaskChat(sessions[id]!));
      const session = chatId === undefined ? undefined : sessions[chatId];
      if (chatId !== undefined && session && !session.archived && inScope(session, worktreeId)) {
        const after = session.parent === undefined ? undefined : subchatAnchor(next, session.parent, parentOf);
        const justOpened = arrived.current !== chatId;
        arrived.current = chatId;
        next = openTab(next, { kind: "chat", chatId }, { after, focus: justOpened, unread: false });
      }
      return canShowChanges && !current.changesClosed ? withChangesTab(next) : next;
    });
  }, [enabled, hostId, projectPath, worktreeId, sessions, chatId, canShowChanges]);
  const shownTabs = where && tabStripShown(set, chatId === undefined) ? where : null;
  return { tabsWhere: where, shownTabs, tabCount: shownTabs ? set.tabs.length : 0 };
}

const PAGES: Partial<Record<OpenTab["kind"], { title: string; icon: IconData }>> = {
  diff: { title: "Changes", icon: FileDiffIcon },
  browser: { title: "Browser", icon: Globe02Icon },
  terminal: { title: "Terminal", icon: ComputerTerminal01Icon },
  new: { title: NEW_TAB_LABEL, icon: GridViewIcon },
};

function useTabs(where: Where, activeChatId: number | undefined, onDone?: () => void, artifactInPanel?: (target: DesignsTab) => void, actions?: TabActions) {
  const session = useSession();
  const inPanel = actions?.openInPanel;
  const openArtifact = artifactInPanel ?? (inPanel ? (target: DesignsTab) => inPanel({ kind: "designs", target }) : undefined);
  const launcherClient = onDone || actions ? session.client : null;
  const artifacts = useArtifactShortcuts(launcherClient, where.projectPath, activeChatId === undefined ? undefined : String(activeChatId), openArtifact);
  const workspace = phoneWorkspace(where);
  const set = useTabSet(workspace);
  const sessions = session.snapshot?.project.path === where.projectPath ? session.snapshot.project.state.sessions : undefined;
  const runs = session.snapshot?.runs.runs;
  const chatOf = (tab: OpenTab) => (tab.kind === "chat" ? sessions?.[tab.chatId] : undefined);
  const sheet = (pathname: "/browser-sheet" | "/terminal-sheet", chatId: number) =>
    router.push({ pathname, params: { hostId: where.hostId, chatId: `${where.projectPath}#${chatId}` } });
  const toChat = (chatId: number, dock?: "terminal") =>
    router.replace({
      pathname: "/chat",
      params: { hostId: where.hostId, projectPath: where.projectPath, id: String(chatId), via: TAB_SWITCH, ...(dock ? { dock } : {}) },
    });
  const keep = (tab: WorkspaceTab) => updateTabSet(workspace, (current) => openTab(current, tab, { focus: false, unread: false }));
  const browser = (chatId: number) => {
    if (!inPanel) return sheet("/browser-sheet", chatId);
    keep({ kind: "browser", chatId, pageId: PHONE_PAGES });
    inPanel({ kind: "browser", target: { hostId: where.hostId, chatId: `${where.projectPath}#${chatId}` } });
  };
  const terminal = (chatId: number) => {
    if (!actions?.terminal) return sheet("/terminal-sheet", chatId);
    keep({ kind: "terminal", chatId, terminalId: PHONE_TERMINALS });
    if (chatId === activeChatId) actions.terminal();
    else toChat(chatId, "terminal");
  };
  const open = (tab: OpenTab) => {
    if (tab.kind === "diff") return actions?.panel?.("changes");
    if (tab.kind === "new" || tab.kind === "chat") updateTabSet(workspace, (current) => selectTab(current, tabId(tab)));
    if (tab.kind === "new") return;
    onDone?.();
    if (tab.kind === "browser") browser(tab.chatId);
    else if (tab.kind === "terminal") terminal(tab.chatId);
    else if (tab.kind === "chat" && tab.chatId !== activeChatId) toChat(tab.chatId);
  };
  const newChat = () => {
    onDone?.();
    const worktree = scopeWorktree(where.worktreeId, sessions);
    router.replace({
      pathname: "/chat",
      params: { hostId: where.hostId, projectPath: where.projectPath, via: TAB_SWITCH, ...(worktree === undefined ? {} : { worktreeId: String(worktree) }) },
    });
  };
  const launch = (id: string, onPanel: ((tab: PanelId) => void) | undefined = actions?.panel) => {
    if (id === "chat") newChat();
    else if (id === OPEN_PARADISE || id === OPEN_ARTIFACT) {
      if (!openArtifact) onDone?.();
      artifacts.select(id);
    } else if ((id === "terminal" || id === "browser") && activeChatId !== undefined) {
      onDone?.();
      if (id === "browser") browser(activeChatId);
      else terminal(activeChatId);
    } else if (id === "changes" || id === "pr") onPanel?.(id);
  };
  const shut = (id: string) => {
    const after = closeTab(tabSet(workspace), id);
    updateTabSet(workspace, () => after);
    if (id !== `chat:${activeChatId}`) return;
    const next = after.tabs.find((tab) => (after.active === "diff" ? tab.kind === "chat" : tabId(tab) === after.active));
    if (next) open(next);
    else newChat();
  };
  const close = async (id: string) => {
    const closing = set.tabs.find((tab) => tabId(tab) === id);
    const chat = closing && chatOf(closing);
    const running = !!chat && !!runs?.[`${where.projectPath}#${chat.id}`];
    const how = chat
      ? chatCloseAction(
          chat.id,
          Object.values(sessions ?? {}).filter((other) => inScope(other, where.worktreeId)),
          running,
        )
      : "close";
    const title = chat ? chatTitle(chat) : "Chat";
    if (how === "confirm-main" && !(await confirm(MAIN_CHAT_CLOSE_TITLE, mainChatCloseMessage(title, placeOf(where)), "Close tab"))) return;
    if (how === "confirm-done" && !(await confirm(RUNNING_CHAT_CLOSE_TITLE, runningChatCloseMessage(title), "Close tab"))) return;
    shut(id);
    if (!chat || (how !== "done" && how !== "confirm-done") || !session.client) return;
    const tab = (reopen: boolean) =>
      updateTabSet(workspace, (current) =>
        reopen ? openTab(current, { kind: "chat", chatId: chat.id }, { focus: false, unread: false }) : closeTab(current, id),
      );
    void closeTabIntoDone({ client: session.client, projectPath: where.projectPath, chatId: chat.id, running, tab });
  };
  const choose = (tab: OpenTab, choice: string) => {
    const id = tabId(tab);
    const at = set.tabs.findIndex((other) => tabId(other) === id);
    if (choice === "close") void close(id);
    else if (choice === "others") updateTabSet(workspace, (current) => closeOtherTabs(current, id));
    else if (choice === "up") updateTabSet(workspace, (current) => moveTab(current, id, at - 1));
    else if (choice === "down") updateTabSet(workspace, (current) => moveTab(current, id, at + 1));
    else if (choice === "parent" && tab.kind === "chat" && sessions?.[tab.chatId]?.parent !== undefined)
      open({ kind: "chat", chatId: sessions[tab.chatId]!.parent! });
  };
  const menu = (tab: OpenTab, index: number): MenuSection[] => [
    ...(chatOf(tab)?.parent !== undefined ? [{ items: [{ id: "parent", title: "Go to parent Chat", systemImage: "arrow.turn.left.up" }] }] : []),
    {
      items: [
        { id: "up", title: "Move up", systemImage: "arrow.up", disabled: index === 0 },
        { id: "down", title: "Move down", systemImage: "arrow.down", disabled: index === set.tabs.length - 1 },
      ],
    },
    {
      items: [
        { id: "close", title: "Close tab", systemImage: "xmark" },
        { id: "others", title: "Close other tabs", systemImage: "square.stack" },
      ],
    },
  ];
  const worktreeId =
    where.worktreeId === LINK_TABS && activeChatId !== undefined ? sessions?.[activeChatId]?.worktree_id : scopeWorktree(where.worktreeId, sessions);
  const worktree = worktreeId === undefined ? undefined : session.snapshot?.project.state.worktrees[worktreeId];
  const describe = (tab: OpenTab) => {
    const chat = chatOf(tab);
    const owner = "chatId" in tab ? sessions?.[tab.chatId] : undefined;
    const page = PAGES[tab.kind];
    const title = page?.title ?? (chat ? chatTitle(chat) : "Chat");
    const mark = chat ? chatMark(chat, runs?.[`${where.projectPath}#${chat.id}`]) : "idle";
    return {
      title,
      chat,
      detail: tab.kind === "diff" ? worktree?.name : page && owner ? chatTitle(owner) : null,
      icon: page?.icon,
      mark,
      subchat: chat?.parent !== undefined,
      unread: Boolean(tab.unread || chat?.unread),
    };
  };
  const front = frontTab(set, activeChatId);
  const addNew = () => updateTabSet(workspace, (current) => openTab(current, newTab()));
  const dropNew = () => front?.startsWith("new:") && updateTabSet(workspace, (current) => closeTab(current, front));
  return { set, front, open, launch, close, choose, menu, describe, addNew, dropNew, pages: artifacts.items };
}

/** The tab in front: a New tab the user opened, or the open Chat's. */
function frontTab(set: { tabs: OpenTab[]; active: string | null }, activeChatId: number | undefined) {
  const blank = set.active?.startsWith("new:") && set.tabs.some((tab) => tabId(tab) === set.active);
  return blank ? set.active : activeChatId === undefined ? null : `chat:${activeChatId}`;
}

/** What + opens in a tab set, as the computer's New tab lists it: a New Chat, the open Chat's Terminal and Browser, and the panels this Chat has. */
function launcher(
  place: TabPlace | null,
  can: { owner: boolean; phone?: boolean; changes?: boolean; pr?: number; pages?: MenuSection["items"] },
): MenuSection[] {
  const open = [
    ...(place ? [{ id: "chat", title: newChatTabLabel(place), systemImage: "square.and.pencil" }] : []),
    ...(can.owner
      ? [
          { id: "terminal", title: "Terminal", systemImage: "apple.terminal" },
          { id: "browser", title: "Browser", systemImage: "globe" },
        ]
      : []),
  ];
  const panels = [
    ...(can.changes ? [{ id: "changes", title: can.phone ? "Changes" : "Diff", systemImage: "plus.forwardslash.minus" }] : []),
    ...(can.pr !== undefined ? [{ id: "pr", title: `Pull request #${can.pr}`, systemImage: "arrow.triangle.pull" }] : []),
    ...(can.pages ?? []),
  ];
  return [open, panels].filter((items) => items.length).map((items) => ({ items }));
}

function NewTabButton({ sections, onSelect }: { sections: MenuSection[]; onSelect: (id: string) => void }) {
  if (!sections.length) return null;
  return (
    <PullDown label={NEW_TAB_LABEL} sections={sections} onSelect={onSelect}>
      <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
        <Icon icon={PlusSignIcon} tone="ink" size={20} />
      </View>
    </PullDown>
  );
}

type PanelScreen = { chatId?: number; worktreeId?: number; pullRequest?: { number: number } };

export function WorkspaceTabsView({
  screen,
  onDone,
  onPanel,
  onArtifact,
  phone = false,
  changesSelected,
}: {
  phone?: boolean;
  changesSelected?: boolean;
  screen: PanelScreen;
  onDone: () => void;
  onPanel: (tab: "changes" | "pr") => void;
  /** Opens Paradise or the Artifact as a tab of this panel where it docks beside the Chat; elsewhere they open full screen. */
  onArtifact?: (tab: ChatTab) => void;
}) {
  const { colors } = useTheme();
  const session = useSession();
  const project = session.snapshot?.project;
  const worktree = screen.worktreeId === undefined ? undefined : String(screen.worktreeId);
  const scope = tabScope(project, screen.chatId, worktree) ?? tabScope(project, undefined, worktree);
  const panels = { changes: screen.worktreeId !== undefined, pr: screen.pullRequest?.number };
  if (!session.client || !project) return null;
  if (scope !== undefined)
    return (
      <WorkspaceTabsList
        where={{ hostId: session.client.url, projectPath: project.path, worktreeId: scope }}
        activeChatId={screen.chatId}
        panels={panels}
        phone={phone}
        changesSelected={changesSelected}
        onDone={onDone}
        onPanel={onPanel}
        onArtifact={onArtifact}
      />
    );
  return (
    <View style={{ padding: space.gutter, flexDirection: "row", alignItems: "center" }}>
      <Text style={{ flex: 1, paddingLeft: space.xs, color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
        Tabs open once this Chat is sent
      </Text>
      <NewTabButton sections={launcher(null, { owner: false, ...panels, phone })} onSelect={(id) => onPanel(id as "changes" | "pr")} />
      {phone && <GlassIconButton label="Close Tabs" systemImage="xmark" icon={Cancel01Icon} onPress={onDone} />}
    </View>
  );
}

function WorkspaceTabsList({
  where,
  activeChatId,
  panels,
  onDone,
  onPanel,
  onArtifact,
  phone,
  changesSelected,
}: {
  phone: boolean;
  changesSelected?: boolean;
  where: Where;
  activeChatId: number | undefined;
  panels: Panels;
  onDone: () => void;
  onPanel: (tab: "changes" | "pr") => void;
  onArtifact?: (tab: ChatTab) => void;
}) {
  const { colors } = useTheme();
  const { width } = useFrame();
  const docks = rightDocks(width);
  const tabs = useTabs(where, activeChatId, onDone, docks && onArtifact ? (target) => onArtifact({ kind: "designs", target }) : undefined, { panel: onPanel });

  const header = (
    <View style={{ flexDirection: "row", alignItems: "center", paddingLeft: space.xs }}>
      <Text style={{ flex: 1, color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{`${tabs.set.tabs.length} open`}</Text>
      <NewTabButton
        sections={launcher(placeOf(where), { owner: activeChatId !== undefined, ...panels, pages: tabs.pages, phone })}
        onSelect={(id) => tabs.launch(id, onPanel)}
      />
      {phone && <GlassIconButton label="Close Tabs" systemImage="xmark" icon={Cancel01Icon} onPress={onDone} />}
    </View>
  );
  const inset = { padding: space.gutter, gap: space.md };
  return phone ? (
    <View style={{ flex: 1, ...inset }}>
      {header}
      <ScrollView>
        <PhoneTabGrid tabs={tabs} where={where} changesSelected={changesSelected} />
      </ScrollView>
    </View>
  ) : (
    <ScrollView contentContainerStyle={inset}>
      {header}
      <TabRows tabs={tabs} activeChatId={activeChatId} />
    </ScrollView>
  );
}

function TabRows({ tabs, activeChatId }: { tabs: WorkspaceTabs; activeChatId: number | undefined }) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        borderRadius: radius.card,
        borderCurve: "continuous",
        overflow: "hidden",
        backgroundColor: colors.surface,
        borderWidth: 0.5,
        borderColor: colors.line,
      }}
    >
      {tabs.set.tabs.map((tab, index) => {
        const shown = tabs.describe(tab);
        const active = tab.kind === "chat" && tab.chatId === activeChatId;
        return (
          <View
            key={tabId(tab)}
            style={{
              minHeight: 56,
              flexDirection: "row",
              alignItems: "center",
              paddingRight: space.sm,
              backgroundColor: active ? colors.hover2 : "transparent",
              borderTopWidth: index ? 0.5 : 0,
              borderTopColor: colors.line,
            }}
          >
            <PullDown
              label={shown.title}
              sections={tabs.menu(tab, index)}
              onSelect={(choice) => tabs.choose(tab, choice)}
              onPress={() => tabs.open(tab)}
              style={{ flex: 1, alignSelf: "stretch" }}
            >
              <View
                accessibilityState={{ selected: active }}
                style={{
                  minHeight: 56,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: space.lg,
                  paddingLeft: shown.subchat ? 36 : space.gutter,
                  paddingRight: space.sm,
                }}
              >
                {shown.subchat && (
                  <View style={{ position: "absolute", left: 12 }}>
                    <Icon icon={CornerDownRightIcon} tone="ink4" size={16} />
                  </View>
                )}
                {shown.icon ? (
                  <Icon icon={shown.icon} tone="ink2" size={20} />
                ) : shown.mark === "idle" || shown.mark === "unread" ? (
                  <Icon icon={BubbleChatIcon} tone="ink2" size={20} />
                ) : (
                  <ChatMarkIcon mark={shown.mark} />
                )}
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    numberOfLines={1}
                    style={{ color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout, fontWeight: active ? "600" : "400" }}
                  >
                    {shown.title}
                  </Text>

                  {shown.detail && (
                    <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
                      {shown.detail}
                    </Text>
                  )}
                </View>
                {shown.unread && !active && <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.accent }} />}
              </View>
            </PullDown>
            <IconButton label={`Close ${shown.title}`} icon={Cancel01Icon} size={36} tone="ink3" onPress={() => void tabs.close(tabId(tab))} />
          </View>
        );
      })}
    </View>
  );
}

/** The iPad's tabs, in the Chat header where the title is: tap to switch, long-press for the tab's menu. */
export function WorkspaceTabStrip({
  where,
  activeChatId,
  actionCount,
  actions,
}: {
  where: Where;
  activeChatId: number | undefined;
  actionCount: number;
  actions: TabActions;
}) {
  const { colors } = useTheme();
  const width = useHeaderStripWidth(actionCount);
  const tabs = useTabs(where, activeChatId, undefined, undefined, actions);
  return (
    <View style={{ width, flexDirection: "row", alignItems: "center" }}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: space.xs, alignItems: "center" }}
        style={{ flexGrow: 0, flexShrink: 1 }}
      >
        {tabs.set.tabs.map((tab, index) => {
          const shown = tabs.describe(tab);
          const active = tabId(tab) === tabs.front;
          const beside = !active && (tab.kind === "browser" || tab.kind === "terminal") && tab.chatId === activeChatId && !!actions.beside?.[tab.kind];
          const lit = active || beside;
          return (
            <View
              key={tabId(tab)}
              style={{
                height: 36,
                maxWidth: 220,
                flexDirection: "row",
                alignItems: "center",
                paddingRight: active ? space.xs : 0,
                borderRadius: radius.full,
                borderCurve: "continuous",
                backgroundColor: active ? colors.hover2 : "transparent",
              }}
            >
              <PullDown
                label={shown.title}
                sections={tabs.menu(tab, index)}
                onSelect={(choice) => tabs.choose(tab, choice)}
                onPress={() => tabs.open(tab)}
                style={{ flexShrink: 1, alignSelf: "stretch" }}
              >
                <View
                  accessibilityState={{ selected: lit }}
                  style={{
                    height: 36,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: space.sm,
                    paddingLeft: space.lg,
                    paddingRight: active ? space.sm : space.lg,
                  }}
                >
                  {shown.subchat && <Icon icon={CornerDownRightIcon} tone="ink4" size={12} />}
                  {shown.icon ? (
                    <Icon icon={shown.icon} tone="ink2" size={16} />
                  ) : shown.mark === "idle" || shown.mark === "unread" ? (
                    <Icon icon={BubbleChatIcon} tone="ink2" size={16} />
                  ) : (
                    <ChatMarkIcon mark={shown.mark} />
                  )}
                  <Text
                    numberOfLines={1}
                    style={{
                      flexShrink: 1,
                      color: lit ? colors.ink : colors.ink2,
                      fontSize: type.subheadline,
                      lineHeight: lineHeight.subheadline,
                      fontWeight: "500",
                    }}
                  >
                    {shown.title}
                  </Text>
                  {shown.unread && !lit && <View style={{ width: 8, height: 8, borderRadius: radius.full, backgroundColor: colors.accent }} />}
                  {beside && <Icon icon={LayoutTwoColumnIcon} tone="ink3" size={12} />}
                </View>
              </PullDown>
              {active && <IconButton label={`Close ${shown.title}`} icon={Cancel01Icon} size={32} tone="ink3" onPress={() => void tabs.close(tabId(tab))} />}
            </View>
          );
        })}
      </ScrollView>
      <IconButton label={NEW_TAB_LABEL} icon={PlusSignIcon} size={44} tone="ink" onPress={tabs.addNew} />
    </View>
  );
}

const LAUNCH_ICONS: Record<string, IconData> = {
  chat: BubbleChatIcon,
  terminal: ComputerTerminal01Icon,
  browser: Globe02Icon,
  changes: FileDiffIcon,
  pr: GitPullRequestIcon,
  [OPEN_PARADISE]: GridViewIcon,
  [OPEN_ARTIFACT]: PaintBoardIcon,
};

/** What each New tab pick opens, under its title: the page has room the computer's menu doesn't. */
const LAUNCH_HINTS: Record<string, string> = {
  chat: "A fresh Chat on the same files",
  terminal: "A shell in this Worktree, docked under the Chat",
  browser: "A page or a local server, beside the Chat",
  changes: "What the Chats changed, file by file",
  pr: "Its checks, reviews and files",
  [OPEN_PARADISE]: "The designs this Chat made",
  [OPEN_ARTIFACT]: "The page this Chat keeps up to date",
};

/**
 * The iPad's New tab, as the computer's: while it is in front, what it can become fills the Chat below the tab strip,
 * one row each. A pick closes the New tab and opens there.
 */
export function NewTabPage({ where, ...props }: NewTabProps & { where: Where | null }) {
  const compact = useSplitLayout().widthClass === "compact";
  return where && !compact ? <NewTabFront where={where} {...props} /> : null;
}

type NewTabProps = { activeChatId: number | undefined; worktreeId: number; pr: { number: number } | null; actions: TabActions };

function NewTabFront({ where, activeChatId, worktreeId, pr, actions }: NewTabProps & { where: Where }) {
  const { colors } = useTheme();
  const top = useSafeAreaInsets().top + chrome.header;
  const tabs = useTabs(where, activeChatId, undefined, undefined, actions);
  if (!tabs.front?.startsWith("new:")) return null;
  const panels = { changes: Number.isFinite(worktreeId), pr: pr?.number };
  const sections = launcher(placeOf(where), { owner: activeChatId !== undefined, ...panels, pages: tabs.pages });
  const pick = (id: string) => {
    tap();
    tabs.dropNew();
    tabs.launch(id);
  };
  return (
    <View
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, { top, alignItems: "center", justifyContent: "center", padding: space.gutter, backgroundColor: colors.page }]}
    >
      <View accessibilityRole="menu" accessibilityLabel={NEW_TAB_LABEL} style={{ width: "100%", maxWidth: 480, gap: space.lg }}>
        <Text
          accessibilityRole="header"
          style={{ color: colors.ink, fontSize: type.title3, lineHeight: lineHeight.title3, fontWeight: "600", paddingLeft: space.xs }}
        >
          {NEW_TAB_LABEL}
        </Text>
        <Group inset={0}>
          {sections
            .flatMap((section) => section.items)
            .map((item) => (
              <LaunchRow key={item.id} item={item} onPress={() => pick(item.id)} />
            ))}
        </Group>
      </View>
    </View>
  );
}

function LaunchRow({ item, onPress }: { item: MenuSection["items"][number]; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityLabel={item.title}
      onPress={onPress}
      style={({ pressed }) => [{ minHeight: 60, flexDirection: "row", alignItems: "center", gap: space.lg }, pressStyle({ pressed, kind: "row" })]}
    >
      <Icon icon={LAUNCH_ICONS[item.id] ?? PlusSignIcon} tone="ink2" size={20} />
      <View style={{ flex: 1, paddingVertical: space.sm }}>
        <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.callout, lineHeight: lineHeight.callout }}>
          {item.title}
        </Text>
        {LAUNCH_HINTS[item.id] ? (
          <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
            {LAUNCH_HINTS[item.id]}
          </Text>
        ) : null}
      </View>
      {item.subtitle ? (
        <Text numberOfLines={1} style={{ maxWidth: 160, color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
          {item.subtitle}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** The Chat a Terminal tab switched to, to show its Terminal docked once it is in front. */
export function terminalRequested(params: { dock?: string; projectPath?: string; id?: string }) {
  return params.dock === "terminal" && params.projectPath && params.id ? `${params.projectPath}#${params.id}` : null;
}

/** The phone header's tab count: a rounded square with the number, and a dot while an unopened tab has news. */
export function TabCountAction({ where, onPress }: { where: Where; onPress: () => void }) {
  const { colors } = useTheme();
  const set = useTabSet(phoneWorkspace(where));
  const count = Math.max(1, set.tabs.length);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Tabs, ${count} open`}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => ({
        width: 44,
        height: 44,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: radius.full,
        backgroundColor: pressed ? colors.hover : "transparent",
      })}
    >
      <View
        style={{
          minWidth: 22,
          height: 22,
          paddingHorizontal: 4,
          borderRadius: radius.chip,
          borderWidth: 1.8,
          borderColor: colors.ink,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ color: colors.ink, fontSize: type.caption1, lineHeight: lineHeight.caption1, fontWeight: "600" }}>{count}</Text>
      </View>
    </Pressable>
  );
}

export type WorkspaceTabs = ReturnType<typeof useTabs>;
