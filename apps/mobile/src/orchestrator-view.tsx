import { isDirectRun } from "@milagre/shared/direct-run";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Platform, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { router } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardChatScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import type { OrchestratorMessage, OrchestratorSnapshot, OrchestratorTask } from "@milagre/shared/orchestrator";
import { pendingMessage, threadRows, workingStatus } from "@milagre/shared/orchestrator-thread";
import { duration, lineHeight, space, type } from "./design-tokens";
import { useDetailPaneWidth } from "./detail-pane";
import { readPermission } from "./hosts-native";
import { Mascot } from "./mascot";
import { useReducedMotion } from "./motion";
import { BriefCard } from "./orchestrator-brief";
import { CheersAfter, useCheers } from "./orchestrator-cheers";
import { columnItems, type BoardItem } from "./orchestrator-board";
import { OrchestratorHeader } from "./orchestrator-header";
import type { OrchestratorImage } from "./orchestrator-images";
import { SentPhotos } from "./orchestrator-photos";
import { useConversationCall } from "./orchestrator-call";
import { OrchestratorCallDivider } from "./orchestrator-call-divider";
import { OrchestratorCallPill } from "./orchestrator-call-pill";
import { OrchestratorPrompt } from "./orchestrator-prompt";
import { replyDraft, ReplySwipe, type ReplyDraft } from "./orchestrator-reply";
import { BulkActions, ReplyCards, SourceChips } from "./orchestrator-reply-cards";
import { answerTyped, QuestionCard, takesTypedAnswer, useAskedAbout } from "./orchestrator-question-card";
import type { OrchestratorStore } from "./orchestrator-store";
import { Bubble, bubbleRadius, EventLine, StartedGroup, TaskRow, TaskRows, TimeLine, useTicker, useUserBubbleFill, WorkingLine } from "./orchestrator-thread";
import { OrchestratorSidePane, useOrchestratorSideShown } from "./orchestrator-side-pane";
import { OrchestratorTour } from "./orchestrator-tour";
import { sentId } from "./orchestrator-waiting-sheet";
import { openAssistantChat, openSentChat } from "./orchestrator-actions";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { Chip, EmptyState, ErrorNotice, GlassIconButton, useStyles } from "./ui";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorClient, type OrchestratorHost } from "./use-orchestrator-client";
import { useOrchestratorBoard } from "./use-orchestrator-board";
import { routableProjects, useOrchestratorProjects } from "./use-orchestrator-lists";

const SUGGESTIONS = ["What's running?", "What needs me?", "Review today's PRs"];
const HIGHLIGHT_MS = 1200;
const NO_TASKS: OrchestratorTask[] = [];
const COLUMN_WIDTH = 680;

const openTask = (id: string) => router.push({ pathname: "/orchestrator-task", params: { id } });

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

/** A quoted message the thread scrolled to: a tint that fades out over it. */
function Highlight() {
  const { colors, motionScale } = useTheme();
  const reduced = useReducedMotion();
  const fade = Math.round(duration.slow * motionScale);
  return (
    <Animated.View
      pointerEvents="none"
      entering={reduced ? undefined : FadeIn.duration(fade)}
      exiting={reduced ? undefined : FadeOut.duration(fade)}
      style={[StyleSheet.absoluteFill, { margin: -space.xs, borderRadius: bubbleRadius, borderCurve: "continuous", backgroundColor: colors.accentTint }]}
    />
  );
}

/** The thread's rows, each message with the one before it, which decides the gap between turns. */
function rowsWithPrevious(messages: readonly OrchestratorMessage[], now: number) {
  const previousOf = new Map(messages.map((entry, at) => [entry.id, messages[at - 1]]));
  return threadRows(messages, now).map((row) => ({ row, before: row.type === "message" ? previousOf.get(row.message.id) : undefined }));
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

/** Scrolls the conversation to a message (a quoted reply) and highlights it for a moment. */
function useJumpTo(scroll: RefObject<ScrollViewInstance | null>, headerHeight: number, reduced: boolean) {
  const positions = useRef(new Map<string, number>());
  const [highlight, setHighlight] = useState<string | null>(null);
  useEffect(() => {
    if (!highlight) return;
    const timer = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlight]);
  const goTo = (id: string) => {
    const y = positions.current.get(id);
    if (y === undefined) return;
    scroll.current?.scrollTo({ y: Math.max(0, y - (Platform.OS === "ios" ? headerHeight : 0) - space.xl), animated: !reduced });
    setHighlight(id);
  };
  return { positions, highlight, goTo };
}

function Conversation({
  snapshot,
  store,
  items,
  home,
  column,
}: {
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
  const projects = routableProjects(listed, home.recent);
  const { settings, messages, tasks } = snapshot;
  const now = useTicker(60_000);
  const fill = useUserBubbleFill(settings.mascotColor);
  const color = settings.mascotColor;
  const scroll = useRef<ScrollViewInstance>(null);
  const following = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  const [dockHeight, setDockHeight] = useState(0);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [sent, setSent] = useState<ReadonlySet<string>>(() => new Set());
  const [focus, setFocus] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [reply, setReply] = useState<ReplyDraft | null>(null);
  const { positions, highlight, goTo } = useJumpTo(scroll, headerHeight, reduced);
  const cheers = useCheers(items, messages.at(-1)?.id ?? null);
  const asked = useAskedAbout();
  const [askedTurn, setAskedTurn] = useState(asked.turn);
  if (asked.turn !== askedTurn) {
    setAskedTurn(asked.turn);
    setFocus(asked.id);
    setCollapsed(false);
  }
  const byTask = useMemo(() => new Map(items.map((item) => [item.task.id, item])), [items]);
  const rows = useMemo(() => rowsWithPrevious(messages, now), [messages, now]);
  const needs = columnItems(items, "needs").filter((item) => !sent.has(sentId(item)));
  const index = Math.max(
    0,
    needs.findIndex((item) => item.task.id === focus),
  );
  const current = collapsed ? undefined : needs[index];
  const pending = pendingMessage(messages);
  const routing = items.find((item) => item.kind === "deciding");
  const projectNames = useMemo(() => projects.map((project) => project.name ?? ""), [projects]);
  const taskTitles = useMemo(() => tasks.map((task) => task.title), [tasks]);
  const call = useConversationCall(home.client, messages, store, settings, { projects: projectNames, tasks: taskTitles });
  const workingSince = pending?.call ? null : (pending?.at ?? routing?.task.createdAt ?? null);
  const empty = messages.length === 0 && workingSince === null;
  const dockPadding = Math.max(insets.bottom, space.lg);
  const lift = dockPadding - space.md;
  const hostName = home.hostName;
  const roles = useMemo(() => new Map(messages.map((entry) => [entry.id, entry.role])), [messages]);
  const centered = column ? ({ width: "100%", maxWidth: COLUMN_WIDTH, alignSelf: "center" } as const) : null;

  const toEnd = useCallback((animated: boolean) => scroll.current?.scrollToEnd({ animated }), []);
  const act = useCallback(
    (method: string, args: unknown[]) =>
      void store.act(method, args).catch((failure: Error) => setSendError(failure.message || "That didn't work. Try again.")),
    [store],
  );
  const send = (prompt: string, images: OrchestratorImage[]) => {
    setSendError("");
    following.current = true;
    const replying = reply;
    const answer = images.length || replying || isDirectRun(prompt) ? null : answerTyped(current, prompt, store, session, home, projects);
    if (answer) {
      const item = current;
      return answer
        .then((result) => {
          if (result === false) throw new Error("This is no longer waiting.");
          if (item) setSent((known) => new Set(known).add(sentId(item)));
          return true;
        })
        .catch((failure: Error) => {
          setSendError(failure.message || "Couldn't send your answer.");
          return false;
        });
    }
    setSending(true);
    setReply(null);
    return readPermission()
      .then((permissionMode) =>
        store.send(prompt, {
          ...(permissionMode ? { permissionMode } : {}),
          ...(images.length ? { images } : {}),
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

  const message = (entry: OrchestratorMessage, previous: OrchestratorMessage | undefined) => {
    const turn = previous && previous.role !== entry.role ? { marginTop: space.lg } : null;
    const task = entry.taskId ? tasks.find((known) => known.id === entry.taskId) : undefined;
    const item = entry.taskId ? byTask.get(entry.taskId) : undefined;
    if (entry.role === "event")
      return (
        <View style={turn}>
          <EventLine message={entry} task={task} client={home.client} projects={projects} hostName={hostName} />
        </View>
      );
    const onReply = entry.id.startsWith("sending-") ? undefined : () => setReply(replyDraft(entry, settings.name));
    const quoted = entry.replyTo ? roles.get(entry.replyTo.id) : undefined;
    const swipe = (node: ReactNode) => (onReply ? <ReplySwipe onReply={onReply}>{node}</ReplySwipe> : node);
    const mentioned = entry.role === "bot" ? (entry.taskIds ?? []).flatMap((id) => byTask.get(id) ?? []) : [];
    return (
      <View style={[{ gap: space.sm }, turn]} onLayout={(event) => positions.current.set(entry.id, event.nativeEvent.layout.y)}>
        {highlight === entry.id ? <Highlight /> : null}
        {entry.role === "user" && entry.images ? <SentPhotos message={entry} client={home.client} /> : null}
        {entry.text
          ? swipe(
              <Bubble
                message={entry}
                fill={fill}
                name={settings.name}
                quoteBar={quoted === "bot" ? color : undefined}
                onQuote={entry.replyTo && quoted ? () => goTo(entry.replyTo!.id) : undefined}
                onReply={onReply}
              />,
            )
          : null}
        {entry.role === "bot" && entry.brief
          ? swipe(
              <BriefCard
                brief={entry.brief}
                task={task}
                client={home.client}
                projects={projects}
                models={session.models}
                hostName={hostName}
                act={act}
                onOpen={item ? () => openTask(item.task.id) : undefined}
                onReply={entry.text ? undefined : onReply}
              />,
            )
          : null}
        {entry.role === "bot" && item && (!entry.brief || item.task.state === "started") ? (
          <TaskRow item={item} client={home.client} projects={projects} onOpen={() => openTask(item.task.id)} />
        ) : null}
        {entry.role === "bot" && mentioned.length ? <TaskRows items={mentioned} client={home.client} projects={projects} onOpen={openTask} /> : null}
        {mentioned.length > 1 ? <BulkActions items={mentioned} start={(id) => store.act("orchestrator:task:start", [id])} /> : null}
        {entry.role === "bot" && entry.cards?.length ? <ReplyCards cards={entry.cards} /> : null}
        {entry.role === "bot" && entry.sources?.length ? <SourceChips sources={entry.sources} /> : null}
      </View>
    );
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
        onEndVisible={(visible) => {
          following.current = visible;
          setAtEnd(visible);
        }}
        onContentSizeChange={() => {
          if (following.current) toEnd(false);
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
        <CheersAfter cheers={cheers} after={null} color={color} />
        {rows.map(({ row, before }) =>
          row.type === "time" ? (
            <TimeLine key={row.key} label={row.label} />
          ) : row.type === "started" ? (
            <StartedGroup key={row.key} messages={row.messages} tasks={tasks} client={home.client} projects={projects} hostName={hostName} />
          ) : row.type === "call" ? (
            <OrchestratorCallDivider key={row.key} messages={row.messages} name={settings.name} live={row.call === call.callId} />
          ) : (
            <Fragment key={row.key}>
              {message(row.message, before)}
              <CheersAfter cheers={cheers} after={row.message.id} color={color} />
            </Fragment>
          ),
        )}
        {workingSince !== null ? <WorkingLine color={color} since={workingSince} status={workingStatus(pending, Boolean(routing))} /> : null}
      </KeyboardChatScrollView>
      <OrchestratorCallPill call={call} name={settings.name} color={color} top={(Platform.OS === "ios" ? headerHeight : 0) + space.sm} />
      <KeyboardStickyView pointerEvents="box-none" offset={{ closed: 0, opened: lift }} style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}>
        {!atEnd ? (
          <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: dockHeight, height: 56, alignItems: "center" }}>
            <GlassIconButton label="Go to bottom" systemImage="chevron.down" icon={ArrowDown01Icon} onPress={() => toEnd(true)} />
          </View>
        ) : null}
        <View
          onLayout={(event) => setDockHeight(event.nativeEvent.layout.height)}
          style={[{ paddingHorizontal: space.md, paddingBottom: dockPadding, gap: space.md }, centered]}
        >
          {empty ? <Suggestions disabled={sending} onPick={(suggestion) => void send(suggestion, [])} /> : null}
          {sendError || call.error ? <ErrorNotice message={sendError || call.error?.text || ""} /> : null}
          {home.client ? (
            <OrchestratorPrompt
              client={home.client}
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
                    messages={messages}
                    projects={projects}
                    store={store}
                    session={session}
                    home={home}
                    onIndex={(next) => setFocus(needs[next]?.task.id ?? null)}
                    onCollapse={() => setCollapsed(true)}
                    onSent={(key) => setSent((known) => new Set(known).add(key))}
                  />
                ) : null
              }
            />
          ) : null}
        </View>
      </KeyboardStickyView>
    </View>
  );
}

export function OrchestratorView() {
  const styles = useStyles();
  const session = useSession();
  const home = useOrchestratorClient();
  const { snapshot, error, unavailable, noConversation, loading, store } = useOrchestrator(home.client);
  const { items } = useOrchestratorBoard(snapshot?.tasks ?? NO_TASKS, home.hostId);
  const paneWidth = useDetailPaneWidth();
  const sideShown = useOrchestratorSideShown();
  const listed = useOrchestratorProjects(home.client);
  if (!home.client) return <EmptyState title="Connect to a computer">Open a computer from the list to use its Orchestrator.</EmptyState>;
  const settings = snapshot?.settings;
  const needs = items.filter((item) => item.column === "needs").length;
  const touring = !!settings?.enabled && !settings.tourDone;
  return (
    <View style={styles.screen}>
      <OrchestratorHeader
        name={settings?.name ?? "Orchestrator"}
        color={settings?.mascotColor ?? ""}
        needs={settings?.enabled ? needs : 0}
        board={!!settings && !settings.boardHidden}
        side={paneWidth !== null && settings?.enabled ? sideShown : null}
        shown={!touring}
        onAssistant={() => openAssistantChat(home, session)}
      />
      {unavailable ? (
        <EmptyState title="Update Milagre on your computer">{"This computer's Milagre doesn't have the Orchestrator yet."}</EmptyState>
      ) : !settings || !snapshot || !store ? (
        loading ? null : (
          <EmptyState title="Couldn't read the Orchestrator">{error || "Open it again, or check the computer's connection."}</EmptyState>
        )
      ) : !settings.enabled ? (
        <EmptyState title="The Orchestrator is off" action={{ title: "Turn it on", onPress: () => void store.saveSettings({ enabled: true }).catch(() => {}) }}>
          One conversation for every Project. It picks the Project, the role, the model and the account, then runs the work as a task Chat.
        </EmptyState>
      ) : noConversation ? (
        <EmptyState
          title={`Update Milagre on ${home.hostName || "your computer"}`}
          action={{ title: "Open the board", onPress: () => router.push("/orchestrator-board") }}
        >
          {`To chat with ${settings.name}, this computer needs a newer Milagre. Its board still works.`}
        </EmptyState>
      ) : (
        <>
          {error ? <ErrorNotice message={error} /> : null}
          <View style={{ flex: 1, flexDirection: "row" }}>
            <View style={{ flex: 1 }}>
              <Conversation snapshot={snapshot} store={store} items={items} home={home} column={paneWidth !== null} />
            </View>
            {paneWidth !== null && sideShown ? (
              <OrchestratorSidePane width={paneWidth} items={items} projects={routableProjects(listed, home.recent)} here={home.hostName || "This computer"} />
            ) : null}
          </View>
        </>
      )}
      {touring && snapshot && store ? <OrchestratorTour snapshot={snapshot} store={store} /> : null}
    </View>
  );
}
