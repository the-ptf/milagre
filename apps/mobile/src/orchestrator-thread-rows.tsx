import { memo, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import type { AgentModels } from "@milagre/shared/model";
import type { OrchestratorMessage } from "@milagre/shared/orchestrator";
import type { IdeaAction } from "@milagre/shared/orchestrator-ideas";
import type { Client } from "./client";
import { duration, space } from "./design-tokens";
import { useReducedMotion } from "./motion";
import { AskedQuestion } from "./orchestrator-asked-question";
import { BriefCard } from "./orchestrator-brief";
import { CheersAfter, type Cheer } from "./orchestrator-cheers";
import type { Projects } from "./orchestrator-cards";
import { OrchestratorCallDivider } from "./orchestrator-call-divider";
import { IdeaMessage } from "./orchestrator-idea-message";
import { OrchestratorVideoStrip } from "./orchestrator-images";
import { SentPhotos } from "./orchestrator-photos";
import { Badged, MessageReactions, ReactionBadge } from "./orchestrator-reactions";
import { ANGELO_COLUMN, ReplySwipe } from "./orchestrator-reply";
import { BulkActions, ReplyCards, SourceChips } from "./orchestrator-reply-cards";
import { Bubble, bubbleRadius, EventLine, StartedGroup, TaskRow, TaskRows, TimeLine } from "./orchestrator-thread";
import { sameEntry, type ThreadEntry } from "./orchestrator-thread-window";
import { Chip } from "./primitives/chip";
import { useTheme } from "./theme";

/** What every row of the thread shares. Its callbacks keep their identity, so it changes only with the data it holds. */
export type ThreadContext = {
  client: Client | null;
  projects: Projects;
  hostName: string;
  /** The computer this thread is on, so its Other drafts stay apart from another computer's. */
  host: string;
  name: string;
  color: string;
  fill: string;
  models: AgentModels | null;
  callId: string | null;
  cheers: readonly Cheer[];
  act: (method: string, args: unknown[]) => void;
  startTask: (taskId: string) => Promise<unknown>;
  answer: (taskId: string, label: string) => Promise<unknown>;
  resolveIdea: (messageId: string, action: IdeaAction) => Promise<unknown>;
  openTask: (taskId: string) => void;
  reply: (message: OrchestratorMessage) => void;
  choose: (message: OrchestratorMessage, choice: string) => void;
  goTo: (messageId: string) => void;
  place: (messageId: string, y: number) => void;
};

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

/** A sent message's photos and videos; with no text to tap, a long press on a photo or a tap on a video shows React and Reply. */
function SentMedia({ message, client, onPress, badge }: { message: OrchestratorMessage; client: Client | null; onPress?: () => void; badge?: ReactNode }) {
  if (!message.images && !message.videos?.length) return null;
  return (
    <Badged end badge={badge} style={{ alignSelf: "flex-end", gap: space.sm, maxWidth: "85%" }}>
      {message.images ? <SentPhotos message={message} client={client} onLongPress={onPress} /> : null}
      {message.videos?.length ? (
        <Pressable
          accessible={!!onPress}
          accessibilityLabel={message.videos.map((video) => `Video ${video.name}`).join(", ")}
          accessibilityActions={onPress ? [{ name: "react", label: "React" }] : undefined}
          onAccessibilityAction={(event) => event.nativeEvent.actionName === "react" && onPress?.()}
          onPress={onPress}
          style={{ alignSelf: "flex-end" }}
        >
          <OrchestratorVideoStrip videos={message.videos} />
        </Pressable>
      ) : null}
    </Badged>
  );
}

/** A message's own content (its photos, idea card or bubble), with its emoji badge on the first one's top corner. */
function MessageBody({
  message,
  quoted,
  context,
  onReply,
  onPress,
}: {
  message: OrchestratorMessage;
  quoted: ThreadEntry["quoted"];
  context: ThreadContext;
  onReply?: () => void;
  onPress?: () => void;
}) {
  const { client, projects } = context;
  const replyTo = message.replyTo;
  const badge = onReply && message.reactions?.length ? <ReactionBadge message={message} name={context.name} act={context.act} /> : null;
  const idea = message.role === "bot" && message.kind === "idea" ? message.idea : undefined;
  const media = message.role === "user" && !message.text && (message.images > 0 || !!message.videos?.length);
  const bubble = message.text ? (
    <Bubble
      message={message}
      fill={context.fill}
      name={context.name}
      quoteBar={quoted === "bot" ? context.color : undefined}
      onQuote={replyTo && quoted ? () => context.goTo(replyTo.id) : undefined}
      onReply={onReply}
      onPress={onPress}
      badge={badge}
    />
  ) : null;
  return (
    <>
      {message.role === "user" ? (
        <SentMedia message={message} client={client} onPress={message.text ? undefined : onPress} badge={media ? badge : null} />
      ) : null}
      {idea ? (
        <IdeaMessage
          message={message}
          idea={idea}
          client={client}
          projects={projects}
          resolve={(action) => context.resolveIdea(message.id, action)}
          onReply={onReply}
          onPress={onPress}
          badge={badge}
        />
      ) : bubble && onReply ? (
        <ReplySwipe onReply={onReply}>{bubble}</ReplySwipe>
      ) : (
        (bubble ?? (badge && !media ? <View style={{ alignSelf: message.role === "user" ? "flex-end" : "flex-start" }}>{badge}</View> : null))
      )}
    </>
  );
}

function Message({ entry, message, highlighted, context }: { entry: ThreadEntry; message: OrchestratorMessage; highlighted: boolean; context: ThreadContext }) {
  const { before, task, item, mentioned, quoted } = entry;
  const { client, projects, hostName } = context;
  const [actions, setActions] = useState(false);
  const turn = before && before.role !== message.role ? { marginTop: space.lg } : null;
  if (message.role === "event")
    return (
      <View style={turn}>
        <EventLine message={message} task={task} client={client} projects={projects} hostName={hostName} />
      </View>
    );
  const onReply = message.id.startsWith("sending-") ? undefined : () => context.reply(message);
  const swipe = (node: ReactNode) => (onReply ? <ReplySwipe onReply={onReply}>{node}</ReplySwipe> : node);
  const toggleActions = onReply ? () => setActions((shown) => !shown) : undefined;
  return (
    <View style={[{ gap: space.sm }, turn]} onLayout={(event) => context.place(message.id, event.nativeEvent.layout.y)}>
      {highlighted ? <Highlight /> : null}
      <MessageBody message={message} quoted={quoted} context={context} onReply={onReply} onPress={toggleActions} />
      {onReply ? <MessageReactions message={message} act={context.act} open={actions} onReply={onReply} onClose={() => setActions(false)} /> : null}
      {message.role === "bot" && message.brief
        ? swipe(
            <BriefCard
              brief={message.brief}
              task={task}
              client={client}
              projects={projects}
              models={context.models}
              hostName={hostName}
              act={context.act}
              onOpen={item ? () => context.openTask(item.task.id) : undefined}
              onReply={message.text ? undefined : onReply}
            />,
          )
        : null}
      {message.role === "bot" && item && (!message.brief || item.task.state === "started") ? (
        <TaskRow item={item} client={client} projects={projects} onOpen={() => context.openTask(item.task.id)} />
      ) : null}
      {mentioned.length ? <TaskRows items={mentioned} client={client} projects={projects} onOpen={context.openTask} /> : null}
      {mentioned.length > 1 ? <BulkActions items={mentioned} start={context.startTask} /> : null}
      {message.role === "bot" && message.cards?.length ? <ReplyCards cards={message.cards} /> : null}
      {message.role === "bot" && message.sources?.length ? <SourceChips sources={message.sources} /> : null}
      {message.role === "bot" && entry.open && message.choices?.length ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.xs, maxWidth: ANGELO_COLUMN }}>
          {message.choices.map((choice) => (
            <Chip key={choice} label={choice} wrap onPress={() => context.choose(message, choice)} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/** Where the Tasks sheet's Answer scrolls to: the question itself, not the message above it. */
export const askedId = (taskId: string) => `asked-${taskId}`;

function ThreadRowBody({ entry, highlighted, context }: { entry: ThreadEntry; highlighted: boolean; context: ThreadContext }) {
  const { row } = entry;
  if (row.type === "time") return <TimeLine label={row.label} />;
  if (row.type === "started")
    return <StartedGroup messages={row.messages} tasks={entry.started} client={context.client} projects={context.projects} hostName={context.hostName} />;
  if (row.type === "call") return <OrchestratorCallDivider messages={row.messages} name={context.name} live={row.call === context.callId} />;
  return <Message entry={entry} message={row.message} highlighted={highlighted} context={context} />;
}

/** One row of Angelo's thread. It renders again only when its own data, the shared context or its highlight changes. */
export const ThreadRowView = memo(
  function ThreadRowView({ entry, highlighted, context }: { entry: ThreadEntry; highlighted: boolean; context: ThreadContext }) {
    const { row } = entry;
    return (
      <>
        <ThreadRowBody entry={entry} highlighted={highlighted} context={context} />
        {entry.asks.map((task) => (
          <View key={`asked-${task.id}`} onLayout={(event) => context.place(askedId(task.id), event.nativeEvent.layout.y)}>
            <AskedQuestion host={context.host} task={task} answer={context.answer} />
          </View>
        ))}
        {row.type === "message" ? <CheersAfter cheers={context.cheers} after={row.message.id} color={context.color} onOpen={context.openTask} /> : null}
      </>
    );
  },
  (a, b) => a.context === b.context && a.highlighted === b.highlighted && sameEntry(a.entry, b.entry),
);
