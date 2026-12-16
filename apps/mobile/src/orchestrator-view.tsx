import { isDirectRun } from "@milagre/shared/direct-run";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Platform, ScrollView, Text, View, type ScrollViewInstance } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardChatScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import { ArrowDown01Icon } from "./icon-data";
import type { OrchestratorMessage, OrchestratorSnapshot, OrchestratorTask, OrchestratorVideo } from "@milagre/shared/orchestrator";
import type { IdeaAction } from "@milagre/shared/orchestrator-ideas";
import { lastStarted, pendingMessage, threadRows, workingLine } from "@milagre/shared/orchestrator-thread";
import { lineHeight, space, type } from "./design-tokens";
import { useDetailPaneWidth } from "./detail-pane";
import { readPermission } from "./hosts-native";
import { Mascot } from "./mascot";
import { useReducedMotion } from "./motion";
import { CheersAfter, useCheers } from "./orchestrator-cheers";
import { columnItems, type BoardItem } from "./orchestrator-board";
import { OrchestratorHeader } from "./orchestrator-header";
import { useAngeloChatFocus } from "./use-angelo-view";
import { isPhoneHeader } from "./chat-phone-header";
import { useSplitLayout } from "./split-context";
import type { OrchestratorImage } from "./orchestrator-images";
import { useWaitingCall } from "./call-when-ready";
import { useConversationCall } from "./orchestrator-call";
import { OrchestratorCallPill } from "./orchestrator-call-pill";
import { OrchestratorPrompt } from "./orchestrator-prompt";
import { replyDraft, type ReplyDraft } from "./orchestrator-reply";
import { answerTyped, QuestionCard, takesTypedAnswer, useAskedAbout } from "./orchestrator-question-card";
import type { OrchestratorStore } from "./orchestrator-store";
import { useTicker, useUserBubbleFill, WorkingLine } from "./orchestrator-thread";
import { dropEndedDrafts } from "./orchestrator-drafts";
import { askedId, ThreadRowView, type ThreadContext } from "./orchestrator-thread-rows";
import { entryOf, THREAD_PAGE, threadEntries, windowAt, windowStart, type ThreadEntry, type WindowFirst } from "./orchestrator-thread-window";
import { OrchestratorTour } from "./orchestrator-tour";
import { answerKey, sentAnswers } from "./orchestrator-answers";
import { DockRoomProvider, useDockRoomSize } from "./dock-room";
import { openAssistantChat, openBoardItem, openSentChat } from "./orchestrator-actions";
import { useComputerViews } from "./all-computers";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { Chip, EmptyState, ErrorNotice, GlassIconButton, useStyles } from "./ui";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient, type OrchestratorHost } from "./use-orchestrator-client";
import { useOrchestratorBoard } from "./use-orchestrator-board";
import { routableProjects, useOrchestratorComputers, useOrchestratorProjects } from "./use-orchestrator-lists";

const SUGGESTIONS = ["What's running?", "What needs me?", "Review today's PRs"];
const HIGHLIGHT_MS = 1200;
const NO_TASKS: OrchestratorTask[] = [];
const COLUMN_WIDTH = 680;
const KEEP_VISIBLE_POSITION = { minIndexForVisible: 0 };
const EARLIER_WITHIN = 400;

function EmptyThread({ color }: { color: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: space.lg, paddingHorizontal: space.xxxl }}>
      <Mascot size={96} color={color} live />
      <Text
        accessibilityRole="header"
        style={{ color: colors.ink, fontSize: type.title2, lineHeight: lineHeight.title2, fontWeight: "600", textAlign: "center" }}
      >
        What should we work on?
      </Text>
    </View>
  );
}

function Suggestions({ disabled, onPick }: { disabled: boolean; onPick: (suggestion: string) => void }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={{ marginHorizontal: -space.md }}
      contentContainerStyle={{ gap: space.md, paddingHorizontal: space.md }}
    >
      {SUGGESTIONS.map((suggestion) => (
        <Chip key={suggestion} label={suggestion} disabled={disabled} onPress={() => onPick(suggestion)} />
      ))}
    </ScrollView>
  );
}

/**
 * Scrolls the conversation to a message (a quoted reply) and highlights it for a moment. A message above the mounted
 * rows mounts them first (`reveal`) and is scrolled to once it is laid out.
 */
function useJumpTo(scroll: RefObject<ScrollViewInstance | null>, headerHeight: number, reduced: boolean, reveal: (messageId: string) => boolean) {
  const positions = useRef(new Map<string, number>());
  const waiting = useRef<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlight]);
  const scrollTo = useCallback(
    (id: string, y: number) => {
      scroll.current?.scrollTo({ y: Math.max(0, y - (Platform.OS === "ios" ? headerHeight : 0) - space.xl), animated: !reduced });
      setHighlight(id);
    },
    [scroll, headerHeight, reduced],
  );
  const latest = useRef({ scrollTo, reveal });
  useLayoutEffect(() => {
    latest.current = { scrollTo, reveal };
  });
  const goTo = useCallback((id: string) => {
    const y = positions.current.get(id);
    if (y !== undefined) return latest.current.scrollTo(id, y);
    if (latest.current.reveal(id)) waiting.current = id;
  }, []);
  const place = useCallback((id: string, y: number) => {
    positions.current.set(id, y);
    if (waiting.current !== id) return;
    waiting.current = null;
    requestAnimationFrame(() => latest.current.scrollTo(id, positions.current.get(id) ?? y));
  }, []);
  return { highlight, goTo, place };
}

/**
 * Follows the Tasks sheet's Answer: opens the composer on that task and scrolls to its question. Also forgets this
 * computer's Other drafts once it reports their task answered or cancelled, not while a Cancel is still in flight.
 */
function useAskedQuestions(
  { entries, messages, tasks }: { entries: readonly ThreadEntry[]; messages: readonly OrchestratorMessage[]; tasks: readonly OrchestratorTask[] },
  host: string,
  goTo: (id: string) => void,
  onAsk: (taskId: string | null) => void,
) {
  const asked = useAskedAbout();
  const [turn, setTurn] = useState(asked.turn);
  if (asked.turn !== turn) {
    setTurn(asked.turn);
    onAsk(asked.id);
  }
  useEffect(() => dropEndedDrafts(host, messages, tasks), [host, messages, tasks]);
  const shown = entries.some((entry) => entry.asks.some((task) => task.id === asked.id));
  useEffect(() => {
    if (shown && asked.id) goTo(askedId(asked.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- jumps once per Answer tap, not each time the thread changes.
  }, [asked.turn]);
}

function useConversationWindow(items: readonly BoardItem[], messages: readonly OrchestratorMessage[], tasks: readonly OrchestratorTask[]) {
  const now = useTicker(60_000);
  const [first, setFirst] = useState<WindowFirst | null>(null);
  const byTask = useMemo(() => new Map(items.map((item) => [item.task.id, item])), [items]);
  const rows = useMemo(() => threadRows(messages, now), [messages, now]);
  const entries = useMemo(() => threadEntries(rows, messages, tasks, byTask), [rows, messages, tasks, byTask]);
  const from = windowStart(entries, first);
  if (!first && entries.length) setFirst(windowAt(entries, from));
  const mounted = useMemo(() => entries.slice(from), [entries, from]);
  const earlier = (to: number) => {
    const next = Math.max(0, to);
    if (next < from) setFirst(windowAt(entries, next));
  };
  const reveal = (id: string) => {
    const at = id.startsWith(askedId("")) ? entries.findIndex((entry) => entry.asks.some((task) => askedId(task.id) === id)) : entryOf(entries, id);
    if (at < 0 || at >= from) return false;
    earlier(at - 1);
    return true;
  };
  return { byTask, entries, from, mounted, earlier, reveal };
}

function useMentionComputers(home: OrchestratorHost) {
  const paired = useOrchestratorComputers(home.client);
  return useMemo(
    () => [
      ...(home.hostName ? [{ id: "home", name: home.hostName, online: true, self: true }] : []),
      ...(paired ?? []).map((computer) => ({ id: computer.id, name: computer.name, online: computer.online })),
    ],
    [home.hostName, paired],
  );
}

function useTaskCalls(store: OrchestratorStore) {
  return useMemo(
    () => ({
      startTask: (taskId: string) => store.act("orchestrator:task:start", [taskId]),
      answer: (taskId: string, label: string) => store.act("orchestrator:task:answer", [taskId, label]),
      resolveIdea: (messageId: string, action: IdeaAction) => store.act("orchestrator:idea:resolve", [messageId, action]),
    }),
    [store],
  );
}

function Conversation({
  readError,
  snapshot,
  store,
  items,
  home,
  column,
}: {
  readError: string;
  snapshot: OrchestratorSnapshot;
  store: OrchestratorStore;
  items: readonly BoardItem[];
  home: OrchestratorHost;
  column: boolean;
}) {
  const session = useSession();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const reduced = useReducedMotion();
  const listed = useOrchestratorProjects(home.client);
  const projects = useMemo(() => routableProjects(listed, home.recent), [listed, home.recent]);
  const mentionComputers = useMentionComputers(home);
  const mentionProjects = useMemo(
    () => projects.map((project) => ({ path: project.path, name: project.name ?? project.path.split("/").pop() ?? project.path })),
    [projects],
  );
  const { settings, messages, tasks } = snapshot;
  const fill = useUserBubbleFill(settings.mascotColor);
  const color = settings.mascotColor;
  const scroll = useRef<ScrollViewInstance>(null);
  const following = useRef(true);
  const viewport = useRef(0);
  const [atEnd, setAtEnd] = useState(true);
  const [dockHeight, setDockHeight] = useState(0);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [focus, setFocus] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [reply, setReply] = useState<ReplyDraft | null>(null);
  const { byTask, entries, from, mounted, earlier, reveal } = useConversationWindow(items, messages, tasks);
  const { highlight, goTo, place } = useJumpTo(scroll, headerHeight, reduced, reveal);
  const cheers = useCheers(items, messages.at(-1)?.id ?? null);
  const openTask = useCallback((id: string) => openBoardItem(byTask.get(id), id, session, home.hostId), [byTask, session, home.hostId]);
  const host = home.hostId ?? "home";
  useAskedQuestions({ entries, messages, tasks }, host, goTo, (id) => {
    setFocus(id);
    setCollapsed(false);
  });
  const needs = columnItems(items, "needs").filter((item) => item.kind !== "needs-answer");
  const index = Math.max(
    0,
    needs.findIndex((item) => item.task.id === focus),
  );
  const current = collapsed ? undefined : needs[index];
  const routing = items.find((item) => item.kind === "deciding");
  const opened = byTask.get(lastStarted(messages) ?? "");
  const working = workingLine(pendingMessage(messages), routing?.task, opened ? { task: opened.task, status: opened.opening } : null);
  const hints = useMemo(() => ({ projects: projects.map((project) => project.name ?? ""), tasks: tasks.map((task) => task.title) }), [projects, tasks]);
  const call = useConversationCall(home.client, messages, store, settings, hints, columnItems(items, "needs").length);
  useWaitingCall(!!home.client && settings.tourDone, call.start);
  const empty = messages.length === 0 && working === null;
  const dockPadding = Math.max(insets.bottom, space.lg);
  const lift = dockPadding - space.md;
  const room = useDockRoomSize({ padding: dockPadding, top: headerHeight, lift });
  const centered = column ? ({ width: "100%", maxWidth: COLUMN_WIDTH, alignSelf: "center" } as const) : null;

  const toEnd = useCallback((animated: boolean) => scroll.current?.scrollToEnd({ animated }), []);
  const act = useCallback(
    (method: string, args: unknown[]) =>
      void store.act(method, args).catch((failure: Error) => setSendError(failure.message || "That didn't work. Try again.")),
    [store],
  );
  const calls = useTaskCalls(store);
  const replyTo = useCallback((message: OrchestratorMessage) => setReply(replyDraft(message, settings.name)), [settings.name]);
  const choose = useCallback(
    (message: OrchestratorMessage, choice: string) => {
      setSendError("");
      following.current = true;
      void readPermission()
        .then((permissionMode) => store.send(choice, { ...(permissionMode ? { permissionMode } : {}), replyTo: { id: message.id, text: message.text } }))
        .catch((failure: Error) => setSendError(failure.message || "Couldn't send that. Try again."));
    },
    [store],
  );
  const context = useMemo<ThreadContext>(
    () => ({
      client: home.client,
      projects,
      hostName: home.hostName,
      host,
      name: settings.name,
      color,
      fill,
      models: session.models,
      callId: call.callId,
      cheers,
      act,
      ...calls,
      openTask,
      reply: replyTo,
      choose,
      goTo,
      place,
    }),
    [
      home.client,
      projects,
      home.hostName,
      host,
      settings.name,
      color,
      fill,
      session.models,
      call.callId,
      cheers,
      act,
      calls,
      openTask,
      replyTo,
      choose,
      goTo,
      place,
    ],
  );
  const send = (prompt: string, images: OrchestratorImage[], videos: OrchestratorVideo[] = []) => {
    setSendError("");
    following.current = true;
    const replying = reply;
    const answer = images.length || videos.length || replying || isDirectRun(prompt) ? null : answerTyped(current, prompt, store, session, home, projects);
    if (answer && current)
      return sentAnswers
        .send(answerKey(current), () => answer)
        .then((failure) => {
          if (failure) setSendError(failure);
          return !failure;
        });
    setSending(true);
    setReply(null);
    return readPermission()
      .then((permissionMode) =>
        store.send(prompt, {
          ...(permissionMode ? { permissionMode } : {}),
          ...(images.length ? { images } : {}),
          ...(videos.length ? { videos: videos.map(({ name, path }) => ({ name, path })) } : {}),
          ...(replying ? { replyTo: { id: replying.id, text: replying.text } } : {}),
        }),
      )
      .then((result) => openSentChat(result, session, home.hostId))
      .catch((failure: Error) => {
        setSendError(failure.message || "Couldn't send that. Try again.");
        if (replying) setReply((shown) => shown ?? replying);
        return false;
      })
      .finally(() => setSending(false));
  };

  return (
    <View style={{ flex: 1 }}>
      <KeyboardChatScrollView
        ref={scroll}
        offset={lift}
        keyboardLiftBehavior="whenAtEnd"
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        maintainVisibleContentPosition={KEEP_VISIBLE_POSITION}
        scrollEventThrottle={32}
        onScroll={({ nativeEvent }) => {
          if (from > 0 && nativeEvent.contentOffset.y <= EARLIER_WITHIN) earlier(from - THREAD_PAGE);
        }}
        onEndVisible={(visible) => {
          following.current = visible;
          setAtEnd(visible);
        }}
        onLayout={(event) => {
          viewport.current = event.nativeEvent.layout.height;
        }}
        onContentSizeChange={(_, height) => {
          if (following.current) toEnd(false);
          if (from > 0 && viewport.current > 0 && height <= viewport.current + EARLIER_WITHIN) earlier(from - THREAD_PAGE);
        }}
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: "flex-end",
          gap: space.sm,
          paddingTop: (Platform.OS === "ios" ? headerHeight : 0) + space.md,
          paddingHorizontal: space.gutter,
          paddingBottom: dockHeight + space.lg,
          ...centered,
        }}
      >
        {empty ? <EmptyThread color={color} /> : null}
        <CheersAfter cheers={cheers} after={null} color={color} onOpen={openTask} />
        {mounted.map((entry) => (
          <ThreadRowView key={entry.row.key} entry={entry} highlighted={entry.row.type === "message" && highlight === entry.row.message.id} context={context} />
        ))}
        {working ? <WorkingLine color={color} {...working} onStop={(id) => act("orchestrator:message:stop", [id])} /> : null}
      </KeyboardChatScrollView>
      <OrchestratorCallPill call={call} name={settings.name} color={color} top={(Platform.OS === "ios" ? headerHeight : 0) + space.sm} />
      <KeyboardStickyView pointerEvents="box-none" offset={{ closed: 0, opened: lift }} style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}>
        {!atEnd ? (
          <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: dockHeight, height: 56, alignItems: "center" }}>
            <GlassIconButton label="Go to bottom" systemImage="chevron.down" icon={ArrowDown01Icon} onPress={() => toEnd(true)} />
          </View>
        ) : null}
        <DockRoomProvider value={room}>
          <View
            onLayout={(event) => setDockHeight(event.nativeEvent.layout.height)}
            style={[{ paddingHorizontal: space.md, paddingBottom: dockPadding, gap: space.md, maxHeight: room, justifyContent: "flex-end" }, centered]}
          >
            {empty ? <Suggestions disabled={sending} onPick={(suggestion) => void send(suggestion, [])} /> : null}
            {sendError || call.error || readError ? <ErrorNotice message={sendError || call.error?.text || readError} /> : null}
            {home.client ? (
              <OrchestratorPrompt
                key={home.hostId ?? "home"}
                client={home.client}
                draftKey={home.hostId ?? "home"}
                projects={mentionProjects}
                computers={mentionComputers}
                bot={{ name: settings.name, color }}
                busy={sending}
                placeholder={takesTypedAnswer(current) && !reply ? "Or type your answer…" : `Ask ${settings.name}`}
                reply={reply}
                onClearReply={() => setReply(null)}
                onSend={send}
                onTalk={() => void call.start()}
                top={
                  current ? (
                    <QuestionCard
                      items={needs}
                      index={index}
                      name={settings.name}
                      projects={projects}
                      store={store}
                      session={session}
                      home={home}
                      onIndex={(next) => setFocus(needs[next]?.task.id ?? null)}
                      onCollapse={() => setCollapsed(true)}
                    />
                  ) : null
                }
              />
            ) : null}
          </View>
        </DockRoomProvider>
      </KeyboardStickyView>
    </View>
  );
}

export function OrchestratorView() {
  const styles = useStyles();
  const session = useSession();
  const home = useOrchestratorClient();
  const angelo = useOrchestrator(home.client);
  const { restoreBoard } = useLocalSearchParams<{ restoreBoard?: string }>();
  useAngeloChatFocus(home.hostId, angelo, restoreBoard === "1");
  const { snapshot, error, unavailable, noConversation, loading, store, confirmed } = angelo;
  const { items } = useOrchestratorBoard(snapshot?.tasks ?? NO_TASKS, home.hostId, confirmed);
  const paneWidth = useDetailPaneWidth();
  const computer = useComputerViews().find((view) => view.hostId === home.hostId);
  const phone = isPhoneHeader(useSplitLayout().widthClass, false);
  const projects = useOrchestratorProjects(phone ? home.client : null);
  const { client: homeClient, hostId } = home;
  const onAssistant = useCallback(() => openAssistantChat({ client: homeClient, hostId }, session), [homeClient, hostId, session]);
  if (!home.client) return <EmptyState title="Connect to a computer">Open a computer from the list to use Angelo.</EmptyState>;
  const settings = snapshot?.settings;
  const needs = items.filter((item) => item.column === "needs").length;
  const touring = !!settings?.enabled && !settings.tourDone;
  return (
    <View style={styles.screen}>
      <OrchestratorHeader
        name={settings?.name ?? "Angelo"}
        color={settings?.mascotColor ?? ""}
        needs={settings?.enabled ? needs : 0}
        board={!!settings && !settings.boardHidden}
        phone={phone}
        projects={projects ? projects.filter((project) => project.included).length : null}
        shown={!touring}
        onAssistant={onAssistant}
      />
      {unavailable ? (
        <EmptyState title="Update Milagre on your computer">{"This computer's Milagre doesn't have Angelo yet."}</EmptyState>
      ) : !settings || !snapshot || !store ? (
        loading ? null : (
          <EmptyState title="Couldn't read Angelo">{error || "Open it again, or check the computer's connection."}</EmptyState>
        )
      ) : !settings.enabled ? (
        <EmptyState title="Angelo is off" action={{ title: "Turn it on", onPress: () => void store.saveSettings({ enabled: true }).catch(() => {}) }}>
          One conversation for every Project. It picks the Project, the role, the model and the account, then runs the work as a task Chat.
        </EmptyState>
      ) : noConversation ? (
        <EmptyState
          title={`Update Milagre on ${home.hostName || "your computer"}`}
          action={settings.boardHidden ? undefined : { title: "Open the board", onPress: () => router.push("/orchestrator-board") }}
        >
          {`To chat with ${settings.name}, this computer needs a newer Milagre.${settings.boardHidden ? "" : " Its board still works."}`}
        </EmptyState>
      ) : (
        <Conversation
          readError={error && computer?.state === "offline" ? `${computer.name} is offline. You can still read saved task Chats.` : error}
          snapshot={snapshot}
          store={store}
          items={items}
          home={home}
          column={paneWidth !== null}
        />
      )}
      {touring && snapshot && store ? <OrchestratorTour snapshot={snapshot} store={store} /> : null}
    </View>
  );
}
