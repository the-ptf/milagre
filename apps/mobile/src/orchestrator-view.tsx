import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, ScrollView, Text, View, type ScrollViewInstance } from "react-native";
import { router } from "expo-router";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KeyboardChatScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import { ArrowDown01Icon } from "@hugeicons/core-free-icons";
import type { OrchestratorMessage, OrchestratorSnapshot, OrchestratorTask } from "@milagre/shared/orchestrator";
import { pendingMessage, threadRows } from "@milagre/shared/orchestrator-thread";
import { lineHeight, space, type } from "./design-tokens";
import { readPermission } from "./hosts-native";
import { Mascot } from "./mascot";
import { BriefCard } from "./orchestrator-brief";
import { columnItems, type BoardItem } from "./orchestrator-board";
import { OrchestratorHeader } from "./orchestrator-header";
import type { OrchestratorImage } from "./orchestrator-images";
import { OrchestratorPrompt } from "./orchestrator-prompt";
import { answerTyped, QuestionCard, takesTypedAnswer, useAskedAbout } from "./orchestrator-question-card";
import type { OrchestratorStore } from "./orchestrator-store";
import { Bubble, CheerLine, EventLine, TaskRow, TimeLine, useTicker, useUserBubbleFill, WorkingLine } from "./orchestrator-thread";
import { OrchestratorTour } from "./orchestrator-tour";
import { sentId } from "./orchestrator-waiting-sheet";
import { useSession } from "./session";
import { useTheme } from "./theme";
import { Chip, EmptyState, ErrorNotice, GlassIconButton, useStyles } from "./ui";
import { useOrchestrator } from "./use-orchestrator";
import { useOrchestratorBoard } from "./use-orchestrator-board";
import { routableProjects, useOrchestratorProjects } from "./use-orchestrator-lists";

const SUGGESTIONS = ["What's running?", "What needs me?", "Review today's PRs"];
const CHEER_MS = 6000;
const NO_TASKS: OrchestratorTask[] = [];

type Cheer = { id: string; text: string };

const openTask = (id: string) => router.push({ pathname: "/orchestrator-task", params: { id } });

/** A task that reached Done while the screen was open, once its Chat had been seen running: Pebble cheers for it. */
function useCheer(items: readonly BoardItem[]) {
  const key = items
    .filter((item) => item.kind === "chat")
    .map((item) => `${item.task.id}:${item.column}`)
    .join(",");
  const [seen, setSeen] = useState<string | null>(null);
  const [cheer, setCheer] = useState<Cheer | null>(null);
  if (key !== seen) {
    setSeen(key);
    if (seen !== null) {
      const before = new Map(seen.split(",").map((entry) => entry.split(":") as [string, string]));
      const finished = items.find((item) => item.kind === "chat" && item.column === "done" && before.has(item.task.id) && before.get(item.task.id) !== "done");
      if (finished)
        setCheer({
          id: finished.task.id,
          text: finished.pullRequest === "merged" ? `Merged ${finished.task.title}` : `Finished ${finished.task.title}`,
        });
    }
  }
  useEffect(() => {
    if (!cheer) return;
    const timer = setTimeout(() => setCheer(null), CHEER_MS);
    return () => clearTimeout(timer);
  }, [cheer]);
  return cheer;
}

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

function Conversation({ snapshot, store, items }: { snapshot: OrchestratorSnapshot; store: OrchestratorStore; items: readonly BoardItem[] }) {
  const session = useSession();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const listed = useOrchestratorProjects(session.client);
  const projects = routableProjects(listed, session.recent);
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
  const cheer = useCheer(items);
  const asked = useAskedAbout();
  const [askedTurn, setAskedTurn] = useState(asked.turn);
  if (asked.turn !== askedTurn) {
    setAskedTurn(asked.turn);
    setFocus(asked.id);
    setCollapsed(false);
  }
  const byTask = useMemo(() => new Map(items.map((item) => [item.task.id, item])), [items]);
  const rows = useMemo(() => {
    const previousOf = new Map(messages.map((entry, at) => [entry.id, messages[at - 1]]));
    return threadRows(messages, now).map((row) => ({ row, before: row.type === "message" ? previousOf.get(row.message.id) : undefined }));
  }, [messages, now]);
  const needs = columnItems(items, "needs").filter((item) => !sent.has(sentId(item)));
  const index = Math.max(
    0,
    needs.findIndex((item) => item.task.id === focus),
  );
  const current = collapsed ? undefined : needs[index];
  const pending = pendingMessage(messages);
  const routing = items.find((item) => item.kind === "deciding");
  const workingSince = pending?.at ?? routing?.task.createdAt ?? null;
  const empty = messages.length === 0 && workingSince === null;
  const dockPadding = Math.max(insets.bottom, space.lg);
  const lift = dockPadding - space.md;
  const hostName = session.hostName;

  const toEnd = useCallback((animated: boolean) => scroll.current?.scrollToEnd({ animated }), []);
  const act = useCallback(
    (method: string, args: unknown[]) =>
      void store.act(method, args).catch((failure: Error) => setSendError(failure.message || "That didn't work. Try again.")),
    [store],
  );
  const send = (prompt: string, images: OrchestratorImage[]) => {
    setSendError("");
    following.current = true;
    const answer = images.length ? null : answerTyped(current, prompt, store, session, projects);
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
    return readPermission()
      .then((permissionMode) => store.send(prompt, { ...(permissionMode ? { permissionMode } : {}), ...(images.length ? { images } : {}) }))
      .then(() => true)
      .catch((failure: Error) => {
        setSendError(failure.message || "Couldn't send that. Try again.");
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
          <EventLine message={entry} task={task} client={session.client} projects={projects} hostName={hostName} />
        </View>
      );
    return (
      <View style={[{ gap: space.sm }, turn]}>
        {entry.text || entry.images ? <Bubble message={entry} fill={fill} /> : null}
        {entry.role === "bot" && entry.brief ? (
          <BriefCard
            brief={entry.brief}
            task={task}
            client={session.client}
            projects={projects}
            models={session.models}
            hostName={hostName}
            act={act}
            onOpen={item ? () => openTask(item.task.id) : undefined}
          />
        ) : null}
        {entry.role === "bot" && item && (!entry.brief || item.task.state === "started") ? (
          <TaskRow item={item} client={session.client} projects={projects} onOpen={() => openTask(item.task.id)} />
        ) : null}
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
        }}
      >
        {empty ? <EmptyThread color={color} /> : null}
        {rows.map(({ row, before }) =>
          row.type === "time" ? <TimeLine key={row.key} label={row.label} /> : <Fragment key={row.key}>{message(row.message, before)}</Fragment>,
        )}
        {workingSince !== null ? <WorkingLine color={color} since={workingSince} /> : null}
        {cheer ? <CheerLine key={cheer.id} color={color} text={cheer.text} /> : null}
      </KeyboardChatScrollView>
      <KeyboardStickyView pointerEvents="box-none" offset={{ closed: 0, opened: lift }} style={{ position: "absolute", left: 0, right: 0, bottom: 0 }}>
        {!atEnd ? (
          <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, bottom: dockHeight, height: 56, alignItems: "center" }}>
            <GlassIconButton label="Go to bottom" systemImage="chevron.down" icon={ArrowDown01Icon} onPress={() => toEnd(true)} />
          </View>
        ) : null}
        <View
          onLayout={(event) => setDockHeight(event.nativeEvent.layout.height)}
          style={{ paddingHorizontal: space.md, paddingBottom: dockPadding, gap: space.md }}
        >
          {empty ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              style={{ marginHorizontal: -space.md }}
              contentContainerStyle={{ gap: space.md, paddingHorizontal: space.md }}
            >
              {SUGGESTIONS.map((suggestion) => (
                <Chip key={suggestion} label={suggestion} disabled={sending} onPress={() => void send(suggestion, [])} />
              ))}
            </ScrollView>
          ) : null}
          {sendError ? <ErrorNotice message={sendError} /> : null}
          {session.client ? (
            <OrchestratorPrompt
              client={session.client}
              busy={sending}
              placeholder={takesTypedAnswer(current) ? "Or type your answer…" : `Ask ${settings.name}`}
              onSend={send}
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
  const { snapshot, error, unavailable, noConversation, loading, store } = useOrchestrator(session.client);
  const { items } = useOrchestratorBoard(snapshot?.tasks ?? NO_TASKS);
  if (!session.client) return <EmptyState title="Connect to a computer">Open a computer from the list to use its Orchestrator.</EmptyState>;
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
        shown={!touring}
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
          title={`Update Milagre on ${session.hostName || "your computer"}`}
          action={{ title: "Open the board", onPress: () => router.push("/orchestrator-board") }}
        >
          {`To chat with ${settings.name}, this computer needs a newer Milagre. Its board still works.`}
        </EmptyState>
      ) : (
        <>
          {error ? <ErrorNotice message={error} /> : null}
          <Conversation snapshot={snapshot} store={store} items={items} />
        </>
      )}
      {touring && snapshot && store ? <OrchestratorTour snapshot={snapshot} store={store} /> : null}
    </View>
  );
}
