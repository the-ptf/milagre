import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeInDown, useAnimatedStyle, withTiming } from "react-native-reanimated";
import { PlayIcon } from "./icon-data";
import type { OrchestratorMessage, OrchestratorTask } from "@milagre/shared/orchestrator";
import { leadingSkill } from "@milagre/shared/orchestrator-thread";
import { promptParts } from "@milagre/shared/prompt-parts";
import { providerName } from "@milagre/shared/providers";
import { mix, readableOn } from "@milagre/shared/themes";
import type { Client } from "./client";
import { duration, lineHeight, space, type } from "./design-tokens";
import { Icon, ProviderLogo } from "./icons";
import { Fold, FoldChip } from "./orchestrator-cheers";
import { Mascot, type MascotGaze } from "./mascot";
import { useReducedMotion } from "./motion";
import { projectName, type BoardItem } from "./orchestrator-board";
import { Badged } from "./orchestrator-reactions";
import { ANGELO_COLUMN, ReplyQuote } from "./orchestrator-reply";
import { TaskMark, type Projects } from "./orchestrator-cards";
import { PullRequestAction } from "./orchestrator-reply-cards";
import { usePointing, useHover } from "./primitives/hover";
import { ProjectIcon } from "./project-icon";
import { promptPartNode } from "./prompt-chip";
import { ShimmerText } from "./running-logo";
import { useTheme } from "./theme";
import { DISABLED_OPACITY, PillButton, pressStyle } from "./ui";

const BUBBLE_RADIUS = 22;
const LOOK: MascotGaze[] = [
  { x: -0.85, y: -0.15 },
  { x: 0.75, y: -0.35 },
  { x: 0.2, y: 0.55 },
  { x: -0.5, y: 0.35 },
  { x: 0.85, y: 0.1 },
  { x: 0, y: -0.7 },
];
const GAZE_MS = 700;

export function useTicker(every: number, running = true) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every, running]);
  return now;
}

/** The owner's bubbles: the mascot's color mixed into the page, kept readable under ink in either scheme. */
export function useUserBubbleFill(color: string) {
  const { colors } = useTheme();
  return useMemo(() => readableOn(mix(colors.page, color, 0.42), colors.page, [colors.ink], 4.5), [colors.page, colors.ink, color]);
}

export function TimeLine({ label }: { label: string }) {
  const { colors } = useTheme();
  return (
    <Text
      accessibilityRole="header"
      style={{
        alignSelf: "center",
        marginTop: space.xl,
        marginBottom: space.sm,
        color: colors.ink3,
        fontSize: type.footnote,
        lineHeight: lineHeight.footnote,
      }}
    >
      {label}
    </Text>
  );
}

export function Bubble({
  message,
  fill,
  name,
  quoteBar,
  onQuote,
  onReply,
  onPress,
  badge,
}: {
  message: OrchestratorMessage;
  fill: string;
  name: string;
  quoteBar?: string;
  onQuote?: () => void;
  onReply?: () => void;
  /** A tap shows the message's React and Reply actions. */
  onPress?: () => void;
  /** The message's emoji, worn on the bubble's top corner. */
  badge?: ReactNode;
}) {
  const { colors, textPx } = useTheme();
  const mine = message.role === "user";
  const quote = message.replyTo;
  const actions = [
    ...(onReply ? [{ name: "reply", label: "Reply" }] : []),
    ...(quote && onQuote ? [{ name: "quote", label: "Go to the quoted message" }] : []),
    ...(onPress ? [{ name: "react", label: "React" }] : []),
  ];
  return (
    <Badged end={mine} badge={badge} style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: mine ? "80%" : ANGELO_COLUMN }}>
      <Pressable
        accessible
        onPress={onPress}
        accessibilityLabel={`${mine ? (message.routine ? `Routine ${message.routine.name}` : "You") : name}${quote ? `, replying to ${quote.text}` : ""}: ${message.text}`}
        accessibilityActions={actions.length ? actions : undefined}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "reply") onReply?.();
          else if (event.nativeEvent.actionName === "quote") onQuote?.();
          else if (event.nativeEvent.actionName === "react") onPress?.();
        }}
        style={{
          backgroundColor: mine ? fill : colors.surface,
          borderRadius: BUBBLE_RADIUS,
          borderCurve: "continuous",
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
          gap: space.xs,
          opacity: message.pending && message.id.startsWith("sending-") ? DISABLED_OPACITY.row : 1,
        }}
      >
        {message.routine ? (
          <Text numberOfLines={1} style={{ color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>
            Routine · {message.routine.name}
          </Text>
        ) : null}
        {quote ? <ReplyQuote text={quote.text} bar={quoteBar ?? colors.ink3} onPress={onQuote} /> : null}
        {message.text ? (
          <Text selectable style={{ color: colors.ink, fontSize: textPx + 1, lineHeight: Math.round((textPx + 1) * 1.375) }}>
            {mine ? <SentText text={message.text} images={message.images} /> : message.text}
          </Text>
        ) : null}
      </Pressable>
    </Badged>
  );
}

const NO_FILES = () => false;
const ANY = () => true;

const NO_CHATS = { chatTitle: () => "Chat" };

/** What you sent Angelo, with its skill, Project, computer and photos as chips. */
function SentText({ text, images }: { text: string; images: number }) {
  const skill = leadingSkill(text);
  const parts = useMemo(
    () => promptParts(text, { skills: skill ? [skill] : [], files: NO_FILES, images, computers: ANY, projects: ANY, orchestrator: false }),
    [text, skill, images],
  );
  return parts.map((part, index) => promptPartNode(part, index, NO_CHATS));
}

function StartedLine({ task, client, projects, hostName }: { task: OrchestratorTask; client: Client | null; projects: Projects; hostName: string }) {
  const { colors } = useTheme();
  const text = { color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote } as const;
  const where = task.computer ?? (hostName || "this computer");
  return (
    <View
      accessible
      accessibilityLabel={`Started ${task.title} in ${projectName(task.projectPath, projects)}${task.provider ? ` with ${providerName(task.provider)}` : ""} on ${where}`}
      style={{ alignSelf: "center", flexDirection: "row", alignItems: "center", gap: space.sm }}
    >
      <Text style={text}>Started</Text>
      {task.projectPath ? <ProjectIcon client={client} path={task.projectPath} name={projectName(task.projectPath, projects)} size={16} /> : null}
      {task.provider ? <ProviderLogo provider={task.provider} size={12} /> : null}
      <Text numberOfLines={1} style={[text, { flexShrink: 1 }]}>
        {task.provider ? `${providerName(task.provider)} on ${where}` : `on ${where}`}
      </Text>
    </View>
  );
}

export function EventLine({
  message,
  task,
  client,
  projects,
  hostName,
}: {
  message: OrchestratorMessage;
  task: OrchestratorTask | undefined;
  client: Client | null;
  projects: Projects;
  hostName: string;
}) {
  const { colors } = useTheme();
  if (message.kind === "started" && task) return <StartedLine task={task} client={client} projects={projects} hostName={hostName} />;
  return (
    <Text
      style={{
        alignSelf: "center",
        textAlign: "center",
        paddingHorizontal: space.xl,
        color: message.kind === "failed" ? colors.redInk : colors.ink3,
        fontSize: type.footnote,
        lineHeight: lineHeight.footnote,
      }}
    >
      {message.text}
    </Text>
  );
}

/** Tasks started one after another, folded into one line: "Started 3 tasks", opened to list where each one runs. */
export function StartedGroup({
  messages,
  tasks,
  client,
  projects,
  hostName,
}: {
  messages: readonly OrchestratorMessage[];
  tasks: readonly OrchestratorTask[];
  client: Client | null;
  projects: Projects;
  hostName: string;
}) {
  return (
    <View style={{ paddingTop: space.md, paddingHorizontal: space.xxs }}>
      <Fold
        lead={
          <FoldChip>
            <Icon icon={PlayIcon} tone="ink2" size={12} />
          </FoldChip>
        }
        label={`Started ${messages.length} tasks`}
      >
        {messages.map((message) => (
          <View key={message.id} style={{ alignItems: "flex-start", paddingVertical: space.xs, paddingLeft: space.xs }}>
            <EventLine message={message} task={tasks.find((task) => task.id === message.taskId)} client={client} projects={projects} hostName={hostName} />
          </View>
        ))}
      </Fold>
    </View>
  );
}

/** A task the Orchestrator talked about, as one row with its live state from the board. */
export function TaskRow({
  item,
  client,
  projects,
  onOpen,
  inList = false,
}: {
  item: BoardItem;
  client: Client | null;
  projects: Projects;
  onOpen: () => void;
  /** A row of TaskRows' card, which draws the surface itself. */
  inList?: boolean;
}) {
  const { colors } = useTheme();
  const { task } = item;
  const project = projectName(task.projectPath, projects);
  const detail = task.state === "waiting" ? "Waiting to start" : item.detail;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${task.title}. ${detail}`}
      onPress={onOpen}
      style={({ pressed }) => [
        {
          alignSelf: "flex-start",
          width: inList ? "100%" : ANGELO_COLUMN,
          minHeight: 56,
          flexDirection: "row",
          alignItems: "center",
          gap: space.md,
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
          backgroundColor: inList ? "transparent" : colors.surface,
          borderRadius: inList ? 0 : BUBBLE_RADIUS,
          borderCurve: "continuous",
        },
        pressStyle({ pressed, kind: "row" }),
      ]}
    >
      {task.projectPath ? <ProjectIcon client={client} path={task.projectPath} name={project} size={24} /> : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: colors.ink, fontSize: type.subheadline, lineHeight: lineHeight.subheadline, fontWeight: "500" }}>
          {task.title}
        </Text>
        <Text
          numberOfLines={item.away ? 2 : 1}
          style={{ color: item.column === "needs" ? colors.orangeInk : colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}
        >
          {task.projectPath && !item.away ? `${project} · ${detail}` : detail}
        </Text>
      </View>
      {inList && item.mergeTarget ? <PullRequestAction item={item} /> : null}
      <TaskMark item={item} />
    </Pressable>
  );
}

/** The tasks a reply is about, as rows in one card: title, Project and where each stands, its PR included. */
export function TaskRows({
  items,
  client,
  projects,
  onOpen,
}: {
  items: readonly BoardItem[];
  client: Client | null;
  projects: Projects;
  onOpen: (taskId: string) => void;
}) {
  const { colors } = useTheme();
  return (
    <View
      style={{
        alignSelf: "flex-start",
        width: ANGELO_COLUMN,
        overflow: "hidden",
        backgroundColor: colors.surface,
        borderRadius: BUBBLE_RADIUS,
        borderCurve: "continuous",
      }}
    >
      {items.map((item, index) => (
        <View key={item.task.id} style={index ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line } : undefined}>
          <TaskRow item={item} client={client} projects={projects} onOpen={() => onOpen(item.task.id)} inList />
        </View>
      ))}
    </View>
  );
}

function Elapsed({ since }: { since: number }) {
  const { colors } = useTheme();
  const now = useTicker(1000);
  return (
    <Text style={{ color: colors.ink4, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontVariant: ["tabular-nums"] }}>
      {`· ${Math.max(0, Math.floor((now - since) / 1000))}s`}
    </Text>
  );
}

/** Pebble looking around while the Orchestrator reads a message, with what it is doing. */
type Working = { color: string; since: number; status: string; messageId?: string; onStop?: (messageId: string) => void };

/** `onStop` stops the work on the owner's message `messageId`, so a new question doesn't wait behind it. */
export function WorkingLine({ color, since, status, messageId, onStop }: Working) {
  const { colors, motionScale } = useTheme();
  const reduced = useReducedMotion();
  const gazeAt = useTicker(GAZE_MS, !reduced);
  const gaze = reduced ? null : LOOK[Math.floor(gazeAt / GAZE_MS) % LOOK.length];
  const style = { color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote } as const;
  const { hovered, ...pointer } = useHover();
  const [focused, setFocused] = useState(false);
  const stopShown = !usePointing() || hovered || focused;
  const stopStyle = useAnimatedStyle(() => ({ opacity: withTiming(stopShown ? 1 : 0, { duration: duration.fast * motionScale }) }), [stopShown, motionScale]);
  return (
    <View
      {...pointer}
      accessibilityLiveRegion="polite"
      accessibilityLabel={status}
      style={{
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        maxWidth: "100%",
        gap: space.md,
        paddingTop: space.md,
        paddingHorizontal: space.xxs,
      }}
    >
      <Mascot size={26} color={color} mood="thinking" gaze={gaze} live />
      <Animated.View
        key={status}
        entering={reduced ? undefined : FadeInDown.duration(Math.round(duration.slow * motionScale))}
        style={{ flexShrink: 1, minWidth: 0 }}
      >
        {reduced ? (
          <Text style={style}>{status}</Text>
        ) : (
          <ShimmerText settledChildren={status} style={style}>
            {status}
          </ShimmerText>
        )}
      </Animated.View>
      <Elapsed since={since} />
      {messageId && onStop ? (
        <Animated.View style={stopStyle}>
          <PillButton
            title="Stop"
            size="small"
            variant="plain"
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onPress={() => onStop(messageId)}
          />
        </Animated.View>
      ) : null}
    </View>
  );
}

export const bubbleRadius = BUBBLE_RADIUS;
