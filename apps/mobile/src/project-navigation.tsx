import { useDoneMarks } from "./settled-marks";
import { tabSet, useWorkspaceTabs } from "./workspace-tabs-store";
import { rowChat } from "./workspace-tabs-kinds";
import { hideRevealed } from "./chat-swipe-row";
import { useDoneRetention } from "./done-retention";
import { type SnoozeMark } from "./snooze-actions";
import { useSnoozeMinutes, useSnoozePresets } from "./snooze-setting";
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { useRailItems, useScopedRailOn } from "./side-rail";
import { FlatList, Platform, RefreshControl, StyleSheet, Text, View, type TextInputInstance } from "react-native";
import { ArrowLeft01Icon, Cancel01Icon } from "./icon-data";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { chatPullRequests } from "@milagre/shared/chats";
import { unreadRunRoutines } from "@milagre/shared/routines";
import type { AgentSession } from "@milagre/shared/model";
import type { Client, Snapshot } from "./client";
import { ALL_CHATS_LABEL } from "@milagre/shared/chats-home";
import { useComposer, useListSnapshot, usePendingChats, useSession, type MobilePendingChat, type Session } from "./session";
import { savedChatPins } from "./hosts-native";
import { useLinks } from "./use-links";
import { useRoutinesAvailable } from "./use-routines";
import { endNamer, linkedLabels } from "./chat-links";
import { LoadingLogo } from "./loading-logo";
import { CircleButton, ErrorNotice, SheetHeader, useStyles } from "./ui";
import { OwnHeader } from "./primitives/sheet";
import { subscribeNavigation, takeNavigation, type NavigationCommand } from "./navigation-commands";
import { ProjectSearch } from "./project-search";
import { useSplitLayout } from "./split-context";
import { useBesideChat } from "./split-chats";
import { useArchiveActivity } from "./archive-progress";
import { deletionKey } from "./archive";
import { BottomToast } from "./primitives/toast";
import { useHistoryToast } from "./undo-history";
import { useAttention } from "./attention";
import { useComputerChatPullRequests, type ComputerPullRequestTargets } from "./use-chat-pull-requests";
import { useLinear } from "./use-linear";
import { useWorktreeLinearIssues } from "./use-worktree-linear-issues";
import { useTheme } from "./theme";
import { useChatRowShow } from "./chat-row-store";
import { useChatList } from "./chat-display-setting";
import { allComputers, useAllComputers, useFoldedProjects } from "./all-computers";
import type { ProjectCopy } from "./all-computers-store";
import { ChatListControls, useControlsBottomInset, useControlsVisibility, type ChatListPage } from "./chat-list-controls";
import { ChatListRail, ChatListSearchField, ChatListTitle, SearchButton } from "./chat-list-header";
import { chatFamily } from "@milagre/shared/subchats";
import { sameDeps, buildHost, type Destination, type Row, type HostBuild, type Show } from "./navigation-build";
import type { MenuSection } from "./primitives/menu";
import { computeRows, searchRows } from "./navigation-rows";
import { ROW_FIELDS, useNavigationActions } from "./navigation-actions";
import { usePhoneMessageSearch } from "./host-search";
import { useProjectReorder } from "./navigation-reorder";
import { NavigationRow, HeaderOverCell, createNavigationRowCache, type RowView } from "./navigation-row";
import { OrchestratorRow } from "./orchestrator-row";

const SHOW: [Show, string, string][] = [
  ["all", "All Chats", "bubble.left.and.bubble.right"],
  ["needs", "Needs me", "exclamationmark.bubble"],
  ["running", "Running", "play.circle"],
  ["archived", "Archived", "archivebox"],
];
const FIELD_SYMBOLS: Record<string, string> = {
  pullRequests: "arrow.triangle.pull",
  linearIssue: "ticket",
  branch: "arrow.triangle.branch",
  diff: "plusminus",
  lastActivity: "clock",
};

/** The list's Filters menu: which Projects, which Chats, and what their rows show. */
function filterMenu(show: Show, rowShow: ReturnType<typeof useChatRowShow>) {
  return [
    { items: [{ id: "choose-projects", title: "Choose projects…", systemImage: "checklist" }] },
    { title: "Show", items: SHOW.map(([id, title, systemImage]) => ({ id, title, systemImage, checked: show === id })) },
    {
      title: "On Chats",
      items: ROW_FIELDS.map((field) => ({ id: `field:${field.id}`, title: field.label, systemImage: FIELD_SYMBOLS[field.id], checked: rowShow[field.id] })),
    },
  ];
}

const MORE_ITEMS = [
  { id: "add", title: "Add Project", systemImage: "folder.badge.plus" },
  { id: "link", title: "Link Projects", systemImage: "link" },
  { id: "canvas", title: "Canvas", systemImage: "square.grid.2x2" },
  { id: "triage", title: "Triage an issue", systemImage: "ladybug" },
];
const MORE_IDS = new Set(MORE_ITEMS.map((item) => item.id));

/** The side rail's More menu, which also opens the pages the bar at the list's bottom holds elsewhere. */
function railMoreMenu(routines: { unread: boolean } | null, pullRequests: boolean) {
  const pages = [
    ...(routines ? [{ id: "routines", title: "Routines", systemImage: "repeat", subtitle: routines.unread ? "Unread Runs" : undefined }] : []),
    ...(pullRequests ? [{ id: "pull-requests", title: "Pull requests", systemImage: "arrow.triangle.pull" }] : []),
  ];
  return [{ items: MORE_ITEMS.slice(0, 3) }, { items: MORE_ITEMS.slice(3) }, ...(pages.length ? [{ items: pages }] : [])];
}

const LIST_OPTIONS = {
  keyboardShouldPersistTaps: "handled",
  keyboardDismissMode: "on-drag",
  initialNumToRender: 12,
  maxToRenderPerBatch: 8,
  windowSize: 5,
} as const;

type NavigationProps = {
  onNavigate: Destination;
  onClose?: () => void;
  activeChatId?: number;
  visible?: boolean;
  docked?: boolean;
  surface?: boolean;
  asPage?: boolean;
};
type Watched = {
  session: Session;
  snapshot: Snapshot | null;
  pendingChats: Record<string, MobilePendingChat>;
};
class Held<T> {
  private value: { current: T } | null = null;
  pick(live: boolean, value: T): T {
    if (live || !this.value) this.value = { current: value };
    return this.value.current;
  }
}

export function ProjectNavigation(props: NavigationProps) {
  const session = useSession();
  const snapshot = useListSnapshot();
  const { pendingChats } = usePendingChats();
  const composer = useComposer();
  const latestComposer = useRef(composer);
  useLayoutEffect(() => {
    latestComposer.current = composer;
  }, [composer]);
  const readComposer = useCallback(() => latestComposer.current, []);
  const [held] = useState(() => new Held<Watched>());
  const watched = held.pick(props.visible ?? true, {
    session,
    snapshot,
    pendingChats,
  });
  return <NavigationBody {...props} session={watched.session} snapshot={watched.snapshot} pendingChats={watched.pendingChats} readComposer={readComposer} />;
}

type BodyProps = NavigationProps & Watched & { readComposer: () => ReturnType<typeof useComposer> };
function withPreviewHandoff(session: ReturnType<typeof useSession>) {
  return {
    ...session,
    openCachedChat(path: string, chatId: number, host?: Parameters<typeof session.openCachedChat>[2]) {
      const copy = allComputers.viewOf(host?.id ?? session.client?.url ?? "")?.copies.get(path);
      return session.openCachedChat(path, chatId, host, copy?.previewOnly ? copy : undefined);
    },
  };
}

const NavigationBody = memo(function NavigationBody({
  onNavigate,
  onClose,
  activeChatId,
  visible = true,
  docked = false,
  surface = docked,
  session,
  snapshot,
  pendingChats,
  readComposer,
  asPage,
}: BodyProps) {
  const { colors } = useTheme();
  const styles = useStyles();
  const links = useLinks(session.client);
  const routinesAvailable = useRoutinesAvailable(session.client);
  const insets = useSafeAreaInsets();
  const attention = useAttention();
  const { cachedProject } = session;
  const currentPath = snapshot?.project.path;
  const currentHostId = session.client?.url;
  const wide = useSplitLayout().widthClass === "wide";
  const beside = useBesideChat();
  const [chatList] = useChatList();
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchQuery = useDeferredValue(query);
  const needle = searchQuery.trim().toLowerCase();
  const searching = !!needle;
  const [show, setShow] = useState<Show>("all");
  const views = useAllComputers({
    visible,
    expandAll: chatList === "list" || searching || show !== "all",
  });
  const folds = useFoldedProjects(views.map((view) => view.hostId));
  const rowShow = useChatRowShow();
  const [doneOpen, setDoneOpen] = useState(false);
  const [snoozedOpen, setSnoozedOpen] = useState(false);
  const [snoozeMinutes] = useSnoozeMinutes();
  const [snoozePresets] = useSnoozePresets();
  const [chatsFolded, setChatsFolded] = useState(false);
  const [subchatOpen, setSubchatOpen] = useState<ReadonlySet<string>>(() => new Set());
  const subchatFolds = useMemo(() => ({ has: (key: string) => !subchatOpen.has(key) }), [subchatOpen]);
  const openRoot =
    currentHostId && currentPath && activeChatId !== undefined
      ? chatFamily(snapshot?.project.state.sessions, `${currentPath}#${activeChatId}`)?.root
      : undefined;
  useEffect(() => {
    if (!openRoot || !currentHostId) return;
    const key = `${currentHostId}|${openRoot}`;
    setSubchatOpen((open) => (open.has(key) ? open : new Set(open).add(key)));
  }, [openRoot, currentHostId, activeChatId]);
  const [doneMarks, setDoneMarks] = useDoneMarks();
  const [tabsOn] = useWorkspaceTabs();
  const [snoozeMarks, setSnoozeMarks] = useState<ReadonlyMap<string, SnoozeMark>>(() => new Map());
  const [page, setPage] = useState<"add" | null>(null);
  const [addHostId, setAddHostId] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const archives = useArchiveActivity();
  const historyToast = useHistoryToast("list");
  const [archiveRequests] = useState(() => new Set<string>());
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const controls = useControlsVisibility();
  const bottomInset = useControlsBottomInset();
  const searchInput = useRef<TextInputInstance>(null);
  const background = surface ? colors.surface : colors.page;
  const selectedFill = surface ? colors.hover2 : colors.hover;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const clientOf = useCallback(
    (hostId: string): Client | null => (hostId === session.client?.url ? session.client : allComputers.clientFor(hostId)),
    [session.client],
  );
  const copyOf = useCallback(
    (hostId: string, projectPath: string): ProjectCopy | undefined =>
      hostId === currentHostId && projectPath === currentPath && snapshot
        ? snapshot
        : (allComputers.viewOf(hostId)?.copies.get(projectPath) ?? (hostId === currentHostId ? cachedProject(projectPath) : undefined)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- views changes exactly when a computer's copies do.
    [currentHostId, currentPath, snapshot, cachedProject, views],
  );
  const load = (hostId: string, projectPath: string): Promise<unknown> =>
    hostId === currentHostId && projectPath === currentPath ? session.refresh() : allComputers.refreshProject(hostId, projectPath).catch(() => {});

  const [cache] = useState(() => new Map<string, { deps: unknown[]; build: HostBuild }>());
  const pinsVersion = useSyncExternalStore(savedChatPins.subscribe, savedChatPins.version);
  useEffect(() => {
    for (const view of views) void savedChatPins.load(view.hostId);
  }, [views]);
  const builds = useMemo(() => {
    const archiving = (hostId: string) => (projectPath: string, chatId: number) =>
      archives.chats.has(`${projectPath}#${chatId}`) && (hostId === currentHostId || archiveRequests.has(`${hostId}|${projectPath}#${chatId}`));
    const next = views.map((view) => {
      const current = view.hostId === currentHostId;
      const deps = [
        view,
        needle,
        show,
        pendingChats,
        archives.chats,
        archives.hidden,
        doneMarks,
        snoozeMarks,
        savedChatPins.pins(view.hostId),
        current ? snapshot : null,
        current ? cachedProject : null,
        current,
        tabsOn,
      ];
      const held = cache.get(view.hostId);
      if (held && sameDeps(held.deps, deps)) return held.build;
      const build = buildHost(view, {
        needle,
        currentHostId,
        snapshot,
        pendingChats,
        archiving: archiving(view.hostId),
        hidden: (projectPath, chatId) => archives.hidden.has(deletionKey(view.hostId, `${projectPath}#${chatId}`)),
        doneMark: (projectPath, chatId) => (doneMarks.size ? doneMarks.get(`${view.hostId}|${projectPath}#${chatId}`) : undefined),
        snoozeMark: (projectPath, chatId) => (snoozeMarks.size ? snoozeMarks.get(`${view.hostId}|${projectPath}#${chatId}`) : undefined),
        fallback: cachedProject,
        show,
        pins: savedChatPins.pins(view.hostId),
        tabs: tabsOn,
      });
      cache.set(view.hostId, { deps, build });
      return build;
    });
    for (const id of cache.keys()) if (!views.some((view) => view.hostId === id)) cache.delete(id);
    return next;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    views,
    needle,
    show,
    pendingChats,
    archives.chats,
    archives.hidden,
    doneMarks,
    snoozeMarks,
    snapshot,
    cachedProject,
    currentHostId,
    cache,
    archiveRequests,
    pinsVersion,
    tabsOn,
  ]);

  const manyHosts = builds.length > 1;
  const { rows, searchable, projectHits } = useMemo(
    () => computeRows({ builds, chatList, needle, show, manyHosts, folds, chatsFolded, doneOpen, snoozedOpen, subchatFolds }),
    [builds, chatList, needle, show, manyHosts, folds, chatsFolded, doneOpen, snoozedOpen, subchatFolds],
  );
  const { hostMatches, hostHits, searchHosts, searchArchived, toggleSearchArchived } = usePhoneMessageSearch({ needle, builds, searchable, clientOf });
  const listRows = useMemo(
    () =>
      needle
        ? searchRows({
            rows,
            needle,
            query: searchQuery,
            searchable,
            hostMatches,
            hostHits,
            hosts: searchHosts,
            archived: searchArchived,
            projectHits,
            manyHosts,
            connected: Boolean(session.client),
            ipad: Platform.OS === "ios" && Platform.isPad,
          })
        : rows,
    [rows, needle, searchQuery, session.client, searchable, hostMatches, hostHits, searchHosts, searchArchived, projectHits, manyHosts],
  );

  const unreadRuns = useMemo(() => {
    const states: Record<string, { sessions: Record<string, AgentSession> }> = {};
    for (const project of builds.find((build) => build.hostId === currentHostId)?.projects ?? [])
      if (project.copy) states[project.path] = project.copy.project.state;
    return unreadRunRoutines(states).size > 0;
  }, [builds, currentHostId]);

  const prTargets = useMemo(() => {
    const byHost = new Map<string, Map<string, Set<string>>>();
    for (const row of listRows) {
      if (row.kind !== "chat" || !row.prPath || !visible) continue;
      let byPath = byHost.get(row.hostId);
      if (!byPath) byHost.set(row.hostId, (byPath = new Map()));
      const refs = byPath.get(row.prPath) || new Set<string>();
      for (const ref of row.prRefs || []) refs.add(ref);
      byPath.set(row.prPath, refs);
    }
    return [...byHost].map(([hostId, paths]): ComputerPullRequestTargets => ({
      hostId,
      client: hostId === currentHostId ? session.client : allComputers.clientFor(hostId),
      targets: [...paths].map(([path, refs]) => ({ path, refs: [...refs] })),
    }));
  }, [listRows, currentHostId, session.client, visible]);
  const prStatus = useComputerChatPullRequests(prTargets);
  const { active: linearActive } = useLinear(session.client);
  const linearPaths = useMemo(
    () => [...new Set(listRows.flatMap((row) => (row.kind === "chat" && row.hostId === currentHostId && row.prPath ? [row.path] : [])))],
    [listRows, currentHostId],
  );
  const linearIssues = useWorktreeLinearIssues(session.client, linearActive ? linearPaths : []);
  const endNames = useMemo(
    () =>
      endNamer(
        links.projects,
        (projectPath, worktreePath) =>
          Object.values(copyOf(currentHostId ?? "", projectPath)?.project.state.worktrees ?? {}).find((worktree) => worktree.path === worktreePath)?.name,
      ),
    [links.projects, copyOf, currentHostId],
  );
  const worktreeForLinks = useCallback(
    (projectPath: string, worktreePath?: string) => {
      const projectId = links.available && worktreePath ? links.projectIdOf(projectPath) : undefined;
      return projectId && worktreePath ? { project_id: projectId, worktree_path: worktreePath } : undefined;
    },
    [links],
  );
  const displayedRows = useMemo(
    () =>
      listRows.map((row) => {
        if (row.kind !== "chat") return row;
        const status = row.prPath ? prStatus[row.hostId]?.[row.prPath] : undefined;
        const current = row.hostId === currentHostId;
        return {
          ...row,
          pullRequests: chatPullRequests(row.prRefs || [], status?.found || {}, row.ownsWorktree ? status?.branch : undefined),
          linearIssue: current && row.prPath ? linearIssues[row.prPath] : undefined,
          linked: current ? linkedLabels(links.links, worktreeForLinks(row.path, row.prPath), endNames).map((end) => end.label) : row.linked,
        };
      }),
    [listRows, currentHostId, prStatus, linearIssues, links.links, worktreeForLinks, endNames],
  );

  const { registerHeader, reorderProjects } = useProjectReorder({ views, currentHostId, session });
  const { actions, enter, startNewChat, addProject, menuChoice, filterChoice } = useNavigationActions({
    busy,
    setBusy,
    setError,
    session: withPreviewHandoff(session),
    currentHostId,
    currentPath,
    activeChatId,
    onNavigate,
    onClose,
    docked,
    snoozeMinutes,
    clientOf,
    copyOf,
    archiveRequests,
    setDoneMarks,
    setSnoozeMarks,
    alive,
    links,
    worktreeForLinks,
    endNames,
    builds,
    readComposer,
    load,
    views,
    addHostId,
    setPage,
    setAddHostId,
    setChatsFolded,
    setDoneOpen,
    setSnoozedOpen,
    setSubchatOpen,
    registerHeader,
    reorderProjects,
    rowShow,
    setShow,
  });
  const filterSections = filterMenu(show, rowShow);
  const doneHours = useDoneRetention(
    views.map((view) => view.hostId),
    clientOf,
    visible,
  );
  const rowView = useMemo<RowView>(
    () => ({
      currentHostId,
      currentPath,
      activeChatId,
      openRoot,
      busy,
      wide,
      beside,
      rowShow,
      chatList,
      selectedFill,
      attention,
      links,
      archivingChats: archives.chats,
      archiveRequests,
      clientOf,
      worktreeForLinks,
      doneHours,
      snoozeMinutes,
      snoozePresets,
      background,
      actions,
      toggleSearchArchived,
    }),
    [
      toggleSearchArchived,
      doneHours,
      snoozeMinutes,
      snoozePresets,
      background,
      currentHostId,
      currentPath,
      activeChatId,
      openRoot,
      busy,
      wide,
      beside,
      rowShow,
      chatList,
      selectedFill,
      attention,
      links,
      archives.chats,
      archiveRequests,
      clientOf,
      worktreeForLinks,
      actions,
    ],
  );
  const [rowCache] = useState(() => createNavigationRowCache<Row, RowView, ProjectCopy>());
  useEffect(() => rowCache.prune(new Set(displayedRows.map((row) => row.key))), [rowCache, displayedRows]);
  const renderItem = useCallback(
    ({ item }: { item: Row }) => {
      const copy = "hostId" in item ? copyOf(item.hostId, item.path) : undefined;
      const props = rowCache.pick(item, rowView, copy);
      return <NavigationRow {...props} />;
    },
    [rowCache, rowView, copyOf],
  );

  const runCommand = useRef<(command: NavigationCommand) => void>(() => {});
  useEffect(() => {
    runCommand.current = (command) => {
      if (command.kind === "new") startNewChat();
      else if (command.kind === "search") openSearch();
      else {
        const row = displayedRows.filter((item) => item.kind === "chat")[command.index];
        if (row?.kind === "chat") void enter(row.hostId, row.path, rowChat(tabSet, row.hostId, row.path, row.chat.id, row.folded), row.pending);
      }
    };
  });
  useEffect(() => {
    if (!visible) return;
    const run = () => {
      const command = takeNavigation();
      if (command) runCommand.current(command);
    };
    run();
    return subscribeNavigation(run);
  }, [visible]);
  const emptyText =
    needle || builds.some((build) => build.projects.length)
      ? "No matching Chats."
      : builds.length
        ? "Add a project from your computer to start a Chat."
        : session.hosts.length
          ? "Every computer is hidden. Show one in Settings."
          : "Pair your computer. Open Settings → Phone & sharing in Milagre on your computer, then scan its pairing code.";
  const { openSearch, title, rail, searchField, routines, pullRequests, openPage } = listChrome({
    show,
    filterSections,
    menuChoice,
    filterChoice,
    startNewChat,
    onNavigate,
    routinesAvailable,
    unreadRuns,
    hasComputers: views.length > 0,
    search: { open: searchOpen, setOpen: setSearchOpen, query, setQuery, input: searchInput, visible },
    setPage,
  });
  const actionsOnRail = useActionsOnRail(!!asPage, page ? null : rail);
  if (page)
    return (
      <View style={[styles.screen, { backgroundColor: background }]}>
        <OwnHeader value={!!asPage}>
          <SheetHeader
            title="Add project"
            style={asPage ? undefined : { paddingTop: insets.top + 8 }}
            leading={<CircleButton label={`Back to ${ALL_CHATS_LABEL}`} icon={ArrowLeft01Icon} onPress={() => setPage(null)} />}
            trailing={onClose && <CircleButton label="Close navigation" icon={Cancel01Icon} onPress={onClose} />}
          />
        </OwnHeader>
        <ProjectSearch onOpen={addProject} />
      </View>
    );
  const notice = error || archives.notice ? <ErrorNotice message={error || archives.notice} /> : null;
  return (
    <View style={[styles.screen, { backgroundColor: background }]}>
      {asPage ? (
        <>
          <OwnHeader value>
            <SheetHeader title={ALL_CHATS_LABEL} center={title("body")} trailing={actionsOnRail ? null : <SearchButton onPress={openSearch} />} />
          </OwnHeader>
        </>
      ) : (
        <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 16, gap: 8, paddingBottom: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ flex: 1, alignItems: "flex-start" }}>{title()}</View>
            {!actionsOnRail && <SearchButton onPress={openSearch} />}
          </View>
          {searchField}
          {notice}
        </View>
      )}
      <FlatList
        data={displayedRows}
        CellRendererComponent={HeaderOverCell}
        contentInsetAdjustmentBehavior={asPage ? "automatic" : "never"}
        ListHeaderComponent={
          <>
            {asPage && searchField && <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>{searchField}</View>}
            {asPage && notice && <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>{notice}</View>}
            {!needle && <OrchestratorRow onNavigate={onNavigate} />}
          </>
        }
        keyExtractor={(row) => row.key}
        {...LIST_OPTIONS}
        onScrollBeginDrag={hideRevealed}
        onScroll={controls.onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingBottom: bottomInset }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void links.refresh();
              void allComputers
                .refreshAll()
                .catch((e) => setError(e.message))
                .finally(() => setRefreshing(false));
            }}
          />
        }
        ListEmptyComponent={<Text style={[styles.muted, { padding: 20 }]}>{emptyText}</Text>}
        extraData={rowView}
        renderItem={renderItem}
      />
      {!actionsOnRail && (
        <ChatListControls hidden={controls.hidden} routines={routines} pullRequests={pullRequests} onOpen={openPage} onNewChat={() => startNewChat()} />
      )}
      {historyToast ? <BottomToast key={historyToast.id} bottom={bottomInset + 8} {...historyToast} /> : null}
      {busy && (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="Opening..."
          accessibilityLiveRegion="polite"
          style={[
            StyleSheet.absoluteFill,
            {
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: `${colors.page}e6`,
            },
          ]}
        >
          <LoadingLogo size={64} />
        </View>
      )}
    </View>
  );
});

type ChromeContext = {
  show: Show;
  filterSections: MenuSection[];
  menuChoice: (id: string) => void;
  filterChoice: (id: string) => void;
  startNewChat: () => unknown;
  onNavigate: Destination;
  routinesAvailable: boolean;
  unreadRuns: boolean;
  hasComputers: boolean;
  search: {
    open: boolean;
    setOpen: (open: boolean) => void;
    query: string;
    setQuery: (query: string) => void;
    input: RefObject<TextInputInstance | null>;
    visible: boolean;
  };
  setPage: (page: null) => void;
};

/** The Chats list's title menu, Search, the side rail's buttons and what the bar at its bottom opens. */
function listChrome({
  show,
  filterSections,
  menuChoice,
  filterChoice,
  startNewChat,
  onNavigate,
  routinesAvailable,
  unreadRuns,
  hasComputers,
  search,
  setPage,
}: ChromeContext) {
  const openSearch = () => {
    setPage(null);
    search.setOpen(true);
    search.input.current?.focus();
  };
  const closeSearch = () => {
    search.setQuery("");
    search.setOpen(false);
  };
  const openPage = (target: ChatListPage) => onNavigate(`/${target}`, target === "settings" ? "sheet" : true);
  const routines = routinesAvailable ? { unread: unreadRuns } : null;
  const titleText = SHOW.find(([id]) => id === show)?.[1] ?? ALL_CHATS_LABEL;
  const title = (size?: "body") => (
    <ChatListTitle
      title={titleText}
      size={size}
      sections={[...filterSections, { items: MORE_ITEMS }]}
      onSelect={(id) => (MORE_IDS.has(id) ? menuChoice(id) : filterChoice(id))}
    />
  );
  const rail = (
    <ChatListRail
      onSearch={openSearch}
      onNewChat={() => void startNewChat()}
      filters={{ sections: filterSections, onSelect: filterChoice, active: show !== "all" }}
      onSettings={() => openPage("settings")}
      more={{
        sections: railMoreMenu(routines, hasComputers),
        onSelect: (id) => (id === "routines" || id === "pull-requests" ? openPage(id) : menuChoice(id)),
      }}
    />
  );
  const searchField = search.open ? (
    <ChatListSearchField query={search.query} onQuery={search.setQuery} onCancel={closeSearch} inputRef={search.input} visible={search.visible} />
  ) : null;
  return { openSearch, title, rail, searchField, routines, pullRequests: hasComputers, openPage };
}

function useActionsOnRail(asPage: boolean, actions: ReactNode) {
  const own = useScopedRailOn() || asPage;
  return useRailItems(own ? actions : null) && own;
}
