import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import Animated, { FadeIn, FadeInDown, FadeOut } from "react-native-reanimated";
import { Image01Icon } from "@hugeicons/core-free-icons";
import type { OrchestratorMessage, OrchestratorTask } from "@milagre/shared/orchestrator";
import { WORKING_STEPS } from "@milagre/shared/orchestrator-thread";
import { providerName } from "@milagre/shared/providers";
import { mix, readableOn } from "@milagre/shared/themes";
import type { Client } from "./client";
import { duration, lineHeight, space, type } from "./design-tokens";
import { Icon, ProviderLogo } from "./icons";
import { Mascot, type MascotGaze } from "./mascot";
import { useReducedMotion } from "./motion";
import { projectName, type BoardItem } from "./orchestrator-board";
import { ReplyQuote } from "./orchestrator-reply";
import { TaskMark, type Projects } from "./orchestrator-cards";
import { ProjectIcon } from "./project-icon";
import { ShimmerText } from "./running-logo";
import { useTheme } from "./theme";
import { DISABLED_OPACITY, pressStyle } from "./ui";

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
const STEP_MS = 1400;
const CHEER_HOP_MS = 2600;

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
}: {
  message: OrchestratorMessage;
  fill: string;
  name: string;
  quoteBar?: string;
  onQuote?: () => void;
  onReply?: () => void;
}) {
  const { colors, textPx } = useTheme();
  const mine = message.role === "user";
  const photos = message.images ? (message.images === 1 ? "1 photo" : `${message.images} photos`) : "";
  const quote = message.replyTo;
  const actions = [
    ...(onReply ? [{ name: "reply", label: "Reply" }] : []),
    ...(quote && onQuote ? [{ name: "quote", label: "Go to the quoted message" }] : []),
  ];
  return (
    <View
      accessible
      accessibilityLabel={`${mine ? "You" : name}${quote ? `, replying to ${quote.text}` : ""}: ${message.text}${photos ? `, ${photos}` : ""}`}
      accessibilityActions={actions.length ? actions : undefined}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "reply") onReply?.();
        else if (event.nativeEvent.actionName === "quote") onQuote?.();
      }}
      style={{
        alignSelf: mine ? "flex-end" : "flex-start",
        maxWidth: mine ? "80%" : "84%",
        backgroundColor: mine ? fill : colors.surface,
        borderRadius: BUBBLE_RADIUS,
        borderCurve: "continuous",
        paddingHorizontal: space.lg,
        paddingVertical: space.md,
        gap: space.xs,
        opacity: message.pending && message.id.startsWith("sending-") ? DISABLED_OPACITY.row : 1,
      }}
    >
      {quote ? <ReplyQuote text={quote.text} bar={quoteBar ?? colors.ink3} onPress={onQuote} /> : null}
      {message.text ? (
        <Text selectable style={{ color: colors.ink, fontSize: textPx + 1, lineHeight: Math.round((textPx + 1) * 1.375) }}>
          {message.text}
        </Text>
      ) : null}
      {photos ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.xs }}>
          <Icon icon={Image01Icon} tone="ink2" size={16} />
          <Text style={{ color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote }}>{photos}</Text>
        </View>
      ) : null}
    </View>
  );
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

/** A task the Orchestrator talked about, as one row with its live state from the board. */
export function TaskRow({ item, client, projects, onOpen }: { item: BoardItem; client: Client | null; projects: Projects; onOpen: () => void }) {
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
          width: "84%",
          minHeight: 56,
          flexDirection: "row",
          alignItems: "center",
          gap: space.md,
          paddingHorizontal: space.lg,
          paddingVertical: space.md,
          backgroundColor: colors.surface,
          borderRadius: BUBBLE_RADIUS,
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
          numberOfLines={1}
          style={{ color: item.column === "needs" ? colors.orangeInk : colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote }}
        >
          {task.projectPath ? `${project} · ${detail}` : detail}
        </Text>
      </View>
      <TaskMark item={item} />
    </Pressable>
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

/** Pebble looking around while the Orchestrator reads a message, over the steps it goes through. */
export function WorkingLine({ color, since }: { color: string; since: number }) {
  const { colors, motionScale } = useTheme();
  const reduced = useReducedMotion();
  const gazeAt = useTicker(GAZE_MS, !reduced);
  const stepAt = useTicker(STEP_MS);
  const gaze = reduced ? null : LOOK[Math.floor(gazeAt / GAZE_MS) % LOOK.length];
  const step = WORKING_STEPS[Math.floor(Math.max(0, stepAt - since) / STEP_MS) % WORKING_STEPS.length] ?? WORKING_STEPS[0];
  const style = { color: colors.ink3, fontSize: type.footnote, lineHeight: lineHeight.footnote } as const;
  return (
    <View
      accessibilityLiveRegion="polite"
      accessibilityLabel={step}
      style={{ flexDirection: "row", alignItems: "center", gap: space.md, paddingTop: space.md, paddingHorizontal: space.xxs }}
    >
      <Mascot size={26} color={color} mood="thinking" gaze={gaze} live />
      <Animated.View key={step} entering={reduced ? undefined : FadeInDown.duration(Math.round(duration.slow * motionScale))}>
        {reduced ? (
          <Text style={style}>{step}</Text>
        ) : (
          <ShimmerText settledChildren={step} style={style}>
            {step}
          </ShimmerText>
        )}
      </Animated.View>
      <Elapsed since={since} />
    </View>
  );
}

/** A task that finished while the screen was open: Pebble hops, then the line stays a moment. */
export function CheerLine({ color, text }: { color: string; text: string }) {
  const { colors, motionScale } = useTheme();
  const reduced = useReducedMotion();
  const [hopping, setHopping] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setHopping(false), CHEER_HOP_MS);
    return () => clearTimeout(timer);
  }, []);
  const fade = Math.round(duration.slow * motionScale);
  return (
    <Animated.View
      entering={reduced ? undefined : FadeIn.duration(fade)}
      exiting={reduced ? undefined : FadeOut.duration(fade)}
      accessibilityLiveRegion="polite"
      style={{ flexDirection: "row", alignItems: "center", gap: space.md, paddingTop: space.md, paddingHorizontal: space.xxs, minHeight: 34 }}
    >
      {hopping ? (
        <Animated.View exiting={reduced ? undefined : FadeOut.duration(fade)}>
          <Mascot size={30} color={color} mood="happy" live />
        </Animated.View>
      ) : null}
      <Text style={{ flexShrink: 1, color: colors.ink2, fontSize: type.footnote, lineHeight: lineHeight.footnote, fontWeight: "600" }}>{text}</Text>
    </Animated.View>
  );
}

export const bubbleRadius = BUBBLE_RADIUS;
