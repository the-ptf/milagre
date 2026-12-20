import { sameRenderValues } from "./render-values";
import { InlineError, pressStyle, TranscriptDivider, useStyles } from "./ui";
import { Alert02Icon, ArrowDown01Icon, ArrowRight01Icon, GitForkIcon, Link04Icon } from "./icon-data";
import { MessageToolbar } from "./message-toolbar";
import { SendLaunch } from "./send-launch";
import { memo, useCallback, useMemo, useRef, useState, type ComponentProps } from "react";
import { Image, Pressable, Text, View, type ViewInstance } from "react-native";
import { activityDuration, stepDisplayTitle, waitingStepIds } from "@milagre/shared/tool-activity";
import { useDisplayValue } from "./display-clock";
import { ActivitySources } from "./activity-source";
import { router } from "expo-router";
import type { AgentRun } from "@milagre/shared/agent-runs";
import type { ChatMessage, ChatStep, LinkedContext, LimitResume } from "@milagre/shared/model";
import { linkedContext, linkedHeading } from "@milagre/shared/linked-message";
import { reportMarker } from "@milagre/shared/subchat-states";
import { SubchatMarker } from "./subchat-marker";
import { activitySummary, loaderActivity, replyActivity, shownAnswer, unspokenThought } from "@milagre/shared/reply-parts";
import { FileChip } from "./file-chip";
import { onlyImageMentions, quoteSegments, sentPromptParts } from "@milagre/shared/prompt-parts";
import { isMentionOfFile, mentionedFile, mentionedFiles } from "@milagre/shared/prompt-mentions";
import type { MentionChat } from "@milagre/shared/prompt-mentions";
import { projectOfKey } from "@milagre/shared/agent-runs";
import { promptPartNode, type PromptPartActions } from "./prompt-chip";
import { promptAccessibilityLabel } from "./prompt-label";
import { useSkillNames } from "./use-skill-names";
import { Markdown } from "./markdown";
import { messageActionProps } from "./message-action-props";
import { MessageActions, selectableMessageText } from "./message-actions";
import { canEditMessage } from "@milagre/shared/message-edit";
import { SentQuote } from "./quote-chips";
import { Icon } from "./icons";
import { isOrchestratorAnswer } from "@milagre/shared/orchestrator";
import { OrchestratorAnswerLine } from "./orchestrator-answer-line";
import { ActivityTitle } from "./activity-item";
import { ToolRow } from "./tool-row";
import { InlineActivityList, useInlineSteps } from "./inline-activity";
import { ArtifactCards, DesignFeedbackCard } from "./artifact";
import { AdvisorResultCard } from "./advisor-result-card";
import { parseCommentReply, parseDesignFeedback } from "@milagre/shared/artifact";
import { CommentReplyCard } from "./comment-reply-card";
import { parsePageComments, type ParsedPageComment } from "@milagre/shared/page-comments";
import { PageCommentsCard } from "./page-comments-card";
import { parseSimulatorComments, simulatorCommentImageName, type ParsedSimulatorComment } from "@milagre/shared/simulator-comments";
import { SimulatorCommentsCard } from "./simulator-comments-card";
import { AnswerCard } from "./answer-card";
import { useToolCallDisplay } from "./chat-display-setting";
import { PullRequestActionCard } from "./pr-action-card";
import { isPullRequestAction } from "@milagre/shared/pr-action";
import { issueCard } from "@milagre/shared/issue-start";
import { IssueCard } from "./issue-card";
import { ComputerUseCard } from "./computer-use-card";
import { HeartbeatCard } from "./heartbeat-card";
import { limitReply, usageLimitOf } from "@milagre/shared/usage-limit";
import { UsageLimitCard } from "./usage-limit-card";
import { useTheme } from "./theme";
import { useMedia } from "./media-source";
import { ViewedImages } from "./viewed-images";
import { hitSlopFor, lineHeight as typeLineHeight, radius, space, type } from "./design-tokens";
import { showImages, type MediaValue, type ViewerImage } from "./viewer-store";
import { useOpenFile } from "./panel-page";

export type MediaSource = (path: string) => MediaValue;

export { useMedia } from "./media-source";
function open(images: ViewerImage[], index: number, thumbs: (ViewInstance | null)[]) {
  void Promise.all(
    images.map(
      (image, i) =>
        new Promise<ViewerImage>((resolve) => {
          const thumb = thumbs[i];
          if (!thumb) {
            resolve(image);
            return;
          }
          thumb.measureInWindow((x, y, width, height) => resolve(width && height ? { ...image, from: { x, y, width, height } } : image));
        }),
    ),
  ).then((measured) => {
    showImages(measured, index);
    router.push("/viewer");
  });
}

function viewerPhotos(message: ChatMessage, media: MediaSource): ViewerImage[] {
  return (message.images || []).map((photo) => ({
    name: photo.name,
    source: photo.dataUrl ? { uri: photo.dataUrl } : photo.path ? media(photo.path) : { uri: "" },
  }));
}

const hasCommentImages = (feedback: ReturnType<typeof parseDesignFeedback>) => !!feedback?.comments.some((comment) => comment.images?.length);

function Photos({ message, media, only, hidden, except }: { message: ChatMessage; media: MediaSource; only?: number[]; hidden?: boolean; except?: string[] }) {
  const { colors } = useTheme();
  const photos = viewerPhotos(message, media);
  const thumbs = useRef<(ViewInstance | null)[]>([]);
  if (!photos.length || hidden) return null;
  const single = !only && photos.length === 1;
  const shown = photos.flatMap((photo, index) => ((only ? only.includes(index + 1) : !except?.includes(photo.name)) ? [{ photo, index }] : []));
  if (!shown.length) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, justifyContent: only ? "flex-start" : "flex-end", maxWidth: 264 }}>
      {shown.map(({ photo, index }) => (
        <Pressable
          key={index}
          ref={(view) => {
            thumbs.current[index] = view;
          }}
          accessibilityRole="imagebutton"
          accessibilityLabel={`${photo.name}. Open full screen`}
          onPress={() => open(photos, index, thumbs.current)}
        >
          <Thumbnail source={photo.source} size={only ? 64 : single ? 220 : 130} />
          <View
            style={{
              position: "absolute",
              left: 6,
              top: 6,
              borderRadius: radius.chip,
              borderCurve: "continuous",
              paddingHorizontal: space.sm,
              paddingVertical: space.xxs,
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.line,
            }}
          >
            <Text style={{ fontSize: type.caption2, lineHeight: typeLineHeight.caption2, fontWeight: "600", color: colors.ink }}>#{index + 1}</Text>
          </View>
        </Pressable>
      ))}
    </View>
  );
}
function Thumbnail({ source, size }: { source: MediaValue; size: number }) {
  const { colors } = useTheme();
  const ready = useMedia(source);
  const style = { width: size, height: size, borderRadius: radius.card, borderCurve: "continuous" as const, backgroundColor: colors.canvas };
  return ready ? <Image source={ready} resizeMode="cover" style={style} /> : <View style={style} />;
}
function GeneratedImage({ step, media }: { step: ChatStep; media: MediaSource }) {
  const { colors } = useTheme();
  const [ratio, setRatio] = useState(4 / 5);
  const thumb = useRef<ViewInstance>(null);
  const shown = !!step.file && step.status === "done";
  const source = shown ? media(step.file!) : null;
  const ready = useMedia(source);
  if (!shown || !source) return null;
  const image: ViewerImage = { source, name: step.file!.split("/").pop() || "Generated image" };
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel="Image. Open full screen"
      ref={thumb}
      onPress={() => open([image], 0, [thumb.current])}
      style={{ width: 240 }}
    >
      {ready ? (
        <Image
          source={ready}
          onLoad={({ nativeEvent }) => {
            const { width, height } = nativeEvent.source;
            if (width && height) setRatio(width / height);
          }}
          style={{
            width: 240,
            aspectRatio: ratio,
            borderRadius: radius.card,
            borderCurve: "continuous",
            borderWidth: 1,
            borderColor: colors.line,
            backgroundColor: colors.canvas,
          }}
        />
      ) : (
        <View
          style={{
            width: 240,
            aspectRatio: ratio,
            borderRadius: radius.card,
            borderCurve: "continuous",
            borderWidth: 1,
            borderColor: colors.line,
            backgroundColor: colors.canvas,
          }}
        />
      )}
    </Pressable>
  );
}
function ActivityRow({
  steps,
  live,
  waitingIds,
  onPress,
  credits,
  expanded,
}: {
  steps: ChatStep[];
  live: boolean;
  waitingIds: string[];
  onPress: () => void;
  /** Unfolded in place (an iPad); absent where it opens the Activity page. */
  expanded?: boolean;
  credits?: number;
}) {
  const { colors } = useTheme();
  const current = live
    ? (steps.find((step) => step.status === "running" && waitingIds.includes(step.id)) ?? steps.findLast((step) => step.status === "running"))
    : undefined;
  const waiting = !!current && waitingIds.includes(current.id);
  const summary = activitySummary(steps, { credits });
  const elapsed = useDisplayValue(1000, (now) => activityDuration(steps, live, now), live);
  const runningCount = steps.filter((step) => step.status === "running").length;
  const label = current
    ? stepDisplayTitle({ ...current, description: undefined, detail: undefined }, !waiting, waiting)
    : live
      ? "Working"
      : summary.text || "Activity";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label.replace(/`/g, "")}${waiting ? ", waiting for approval" : ""}${!current && summary.failed ? `, ${summary.failed} failed` : ""}. Show activity`}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      onPress={onPress}
      style={({ pressed }) => [
        { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", maxWidth: "100%", gap: space.md, minHeight: 44 },
        pressStyle({ pressed, kind: "row" }),
      ]}
    >
      <ActivitySources steps={steps} />
      <View style={{ flexShrink: 1 }}>
        {current && (runningCount <= 1 || waiting) ? (
          <ActivityTitle
            key={current.id}
            title={label}
            shimmer={!waiting}
            style={{ color: colors.ink2, fontSize: type.subheadline, lineHeight: typeLineHeight.subheadline }}
          />
        ) : (
          <Text numberOfLines={1} style={{ color: colors.ink2, fontSize: type.subheadline, lineHeight: typeLineHeight.subheadline }}>
            {current && runningCount > 1 ? `Running ${runningCount} calls` : label}
          </Text>
        )}
      </View>
      {waiting && <Text style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: typeLineHeight.caption1 }}>Waiting for approval</Text>}
      {summary.failed > 0 && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <Icon icon={Alert02Icon} tone="red" size={12} />
          <Text style={{ color: colors.redInk, fontSize: type.caption1, lineHeight: typeLineHeight.caption1 }}>{summary.failed} failed</Text>
        </View>
      )}
      {!!elapsed && (
        <Text style={{ color: colors.ink3, fontSize: type.caption1, lineHeight: typeLineHeight.caption1, fontVariant: ["tabular-nums"] }}>{elapsed}</Text>
      )}
      <Icon icon={expanded ? ArrowDown01Icon : ArrowRight01Icon} tone="ink3" size={12} />
    </Pressable>
  );
}
function ReplyActivity({
  reply,
  text,
  steps,
  run,
  waitingIds,
  openActivity,
  media,
  basePath,
  credits,
  message,
}: {
  message?: ChatMessage;
  reply: ReturnType<typeof replyActivity>;
  text: string;
  steps: ChatStep[];
  run?: AgentRun;
  waitingIds: string[];
  openActivity: (stepId?: string) => void;
  media: MediaSource;
  basePath?: string;
  credits?: number;
}) {
  const [toolCallDisplay] = useToolCallDisplay();
  const { inline, whole } = useInlineSteps(steps, message?.id, !!run);
  const [unfolded, setUnfolded] = useState(false);
  const stepRow = (step: ChatStep) => (
    <ToolRow
      key={step.id}
      step={inline ? whole(step) : step}
      live={!!run}
      waiting={waitingIds.includes(step.id)}
      onPress={inline ? undefined : () => openActivity(step.id)}
    />
  );
  if (toolCallDisplay === "full")
    return reply.activity.map((entry, index) =>
      entry.type === "step" ? stepRow(entry.step) : selectableReplyText({ key: `text-${index}`, text: entry.text, media, basePath }),
    );
  const held = run && !run.questions.length ? loaderActivity(text, steps, waitingIds) : [];
  const shown = reply.activity.flatMap((entry) => (entry.type === "step" && !held.includes(entry.step) ? [entry.step] : []));
  const only = shown.length === 1 && reply.activity.every((entry) => entry.type === "step") ? shown[0] : undefined;
  if (only) return stepRow(only);
  if (!shown.length) return null;
  const live = !!run && !held.length && (!reply.answer.trim() || shown.some((step) => step.status === "running"));
  const row = (
    <ActivityRow
      steps={shown}
      live={live}
      waitingIds={waitingIds}
      expanded={inline ? unfolded : undefined}
      onPress={inline ? () => setUnfolded(!unfolded) : () => openActivity()}
      credits={credits}
    />
  );
  if (!inline || !unfolded) return row;
  return (
    <View style={{ gap: 4 }}>
      {row}
      <InlineActivityList entries={reply.activity} whole={whole} live={!!run} waitingIds={waitingIds} />
    </View>
  );
}

function LinkedHeader({ context, onOpenChat }: { context: LinkedContext; onOpenChat?: (chatKey: string) => void }) {
  const { colors } = useTheme();
  const { text, chat } = linkedHeading(context);
  const open = chat && onOpenChat ? () => onOpenChat(chat) : undefined;
  return (
    <Pressable
      accessibilityRole={open ? "link" : undefined}
      accessibilityHint={open ? "Opens that Chat" : undefined}
      disabled={!open}
      onPress={open}
      // The 16pt line still takes a 44pt touch.
      hitSlop={open ? hitSlopFor(typeLineHeight.caption1) : undefined}
      style={({ pressed }) => [
        { flexDirection: "row", alignItems: "center", gap: space.sm, alignSelf: "flex-start", maxWidth: "100%" },
        pressStyle({ pressed }),
      ]}
    >
      <Icon icon={Link04Icon} color={open ? colors.accentInk : colors.ink3} size={12} />
      <Text
        numberOfLines={1}
        style={{ flexShrink: 1, color: open ? colors.accentInk : colors.ink3, fontSize: type.caption1, lineHeight: typeLineHeight.caption1, fontWeight: "500" }}
      >
        {text}
      </Text>
    </Pressable>
  );
}

function openMention(open: (params: { path: string }) => void, path: string, attached: string[], root: string) {
  const file = mentionedFile(path, attached, root);
  if (file) open({ path: file });
}

export type ReplyChat = Pick<MentionChat, "id" | "title" | "available">;
const NO_MENTION_CHATS: readonly ReplyChat[] = [];
function chatChipActions(chats: readonly ReplyChat[], chatId: string | undefined, onOpenChat: ((chatKey: string) => void) | undefined) {
  return {
    chatTitle: (id: number) => chats.find((chat) => chat.id === id)?.title ?? "Chat",
    openChat: (id: number) =>
      chatId && onOpenChat && chats.some((chat) => chat.id === id && chat.available) ? () => onOpenChat(`${projectOfKey(chatId)}#${id}`) : undefined,
  };
}

function useUserPrompt(message: ChatMessage | undefined, run: AgentRun | undefined, basePath: string | undefined, chats: readonly ReplyChat[]) {
  const skillNames = useSkillNames(message?.role === "user" ? basePath : undefined);
  const userBody = message?.role === "user" ? (run?.text ?? message.body ?? "") : "";
  const userFiles = message?.files;
  const userImages = message?.images?.length ?? 0;
  const answered = message?.role === "user" ? message.answered : undefined;
  const { userSegments, answeredParts } = useMemo(() => {
    const options = {
      skills: skillNames,
      files: isMentionOfFile(userFiles ?? [], basePath ?? ""),
      images: userImages,
      chats: (id: number) => chats.some((chat) => chat.id === id),
    };
    return {
      userSegments: quoteSegments(userBody).map((segment) =>
        segment.kind === "quote" ? { ...segment, parts: [] } : { ...segment, parts: sentPromptParts(segment.text, options) },
      ),
      answeredParts: answered?.map((item) => sentPromptParts(item.answers.join(", "), options)) ?? [],
    };
  }, [userBody, answered, skillNames, userFiles, basePath, userImages, chats]);
  const typed = userSegments.filter((segment) => segment.kind === "text");
  const userText = typed.map((segment) => segment.text).join("\n\n");
  return { userSegments, answeredParts, userText, userImages };
}

type ChatReplyProps = {
  chats?: readonly ReplyChat[];
  message?: ChatMessage;
  onOpenChat?: (chatKey: string) => void;
  onFork?: (messageId: number) => void;
  onEdit?: (messageId: number) => void;
  actionsVisible?: boolean;
  onShowActions?: () => void;
  highlighted?: boolean;
  run?: AgentRun;
  onActivity: (message: string, stepId?: string) => void;
  media: MediaSource;
  basePath?: string;
  chatId?: string;
  designChoice?: string;
  designsMoved?: number;
  limitProjectPath?: string;
  limitPending?: LimitResume;
  limitResumeBlocked?: boolean;
  limitResumeAvailable?: boolean;
};

/** A finished reply in folded display; Full display keeps every text where it was said. */
const settledReply = (run: AgentRun | undefined, display: string) => !run && display !== "full";

export const ChatReply = memo(function ChatReply({
  chats = NO_MENTION_CHATS,
  message,
  run,
  onActivity,
  media,
  basePath,
  chatId,
  designChoice,
  designsMoved,
  limitProjectPath,
  limitPending,
  limitResumeBlocked,
  limitResumeAvailable,
  highlighted = false,
  onOpenChat,
  onFork,
  onEdit,
  actionsVisible,
  onShowActions,
}: ChatReplyProps) {
  const { colors, textPx } = useTheme();
  const styles = useStyles();
  const openFile = useOpenFile();
  const { userSegments, answeredParts, userText, userImages } = useUserPrompt(message, run, basePath, chats);
  const savedMedia = useCallback((path: string) => media(message?.images?.find((image) => image.sourcePath === path)?.path || path), [media, message?.images]);
  const openActivity = (stepId?: string) => onActivity(message ? String(message.id) : "run", stepId);
  const text = run?.text ?? limitReply(message).reply;
  const allSteps = run?.steps ?? message?.steps ?? [];
  const [toolCallDisplay] = useToolCallDisplay();
  const reply = replyActivity(text, allSteps, { settled: settledReply(run, toolCallDisplay) });
  const heartbeats = reply.heartbeats;
  const waitingIds = waitingStepIds(run?.approvals);
  const { feedback, commentReply, sentComments } = userCards(message, text);
  const prAction = message?.role === "user" && isPullRequestAction(message.context) ? message.context : null;
  const issue = message?.role === "user" ? issueCard(message.context) : null;
  const thought = !run || run.questions.length ? unspokenThought(text, allSteps) : "";
  const limit = !run && message?.role === "assistant" ? usageLimitOf(message) : null;
  const advisor = typeof message?.context === "object" && message.context?.kind === "advisor-result" ? message.context : null;
  const linked = linkedContext(message);
  const editThis = editAction(onEdit, message, run, [feedback, commentReply, sentComments]);
  if (typeof message?.context === "object" && message.context?.kind === "chat-fork") {
    const context = message.context;
    return <TranscriptDivider icon={GitForkIcon} label={`Forked from ${context.title}`} onPress={() => onOpenChat?.(context.from)} />;
  }
  if (advisor)
    return (
      <View style={{ paddingVertical: 8 }}>
        <AdvisorResultCard context={advisor} body={text} highlighted={highlighted} media={savedMedia} basePath={basePath} />
      </View>
    );
  if (message?.role === "user" && linked)
    return (
      <View style={{ gap: 6, paddingVertical: 4 }}>
        <LinkedHeader context={linked} onOpenChat={onOpenChat} />
        <MessageActions text={text} from="user">
          {(openActions, swap) => (
            <View
              style={{
                borderWidth: 1,
                borderColor: colors.line,
                borderRadius: radius.card,
                borderCurve: "continuous",
                paddingVertical: space.lg,
                paddingHorizontal: space.xl,
                ...(highlighted ? { outlineWidth: 1.5, outlineColor: colors.accent, outlineStyle: "solid" as const } : {}),
              }}
            >
              {swap(
                <Text
                  selectable={selectableMessageText}
                  style={{ color: colors.ink, fontSize: textPx, lineHeight: Math.round(textPx * 1.4667) }}
                  {...messageActionProps(openActions)}
                >
                  {text}
                </Text>,
              )}
            </View>
          )}
        </MessageActions>
      </View>
    );
  if (message?.role === "user") {
    const root = basePath ?? "";
    const attached = message.files ?? [];
    const inline = mentionedFiles(text, attached, root);
    const lineHeight = Math.round(textPx * 1.4667);
    const chipActions: PromptPartActions = {
      ...chatChipActions(chats, chatId, onOpenChat),
      openFile: (path) => openMention(openFile, path, attached, root),
      openImage: (index) => open(viewerPhotos(message, media), index - 1, []),
    };
    return (
      <SendLaunch clientMessageId={message.clientMessageId} style={{ alignSelf: "flex-end", alignItems: "flex-end", gap: 6, maxWidth: "88%" }}>
        <Photos message={message} media={media} hidden={hasCommentImages(feedback)} except={captureNames(sentComments)} />
        {message.files
          ?.filter((file) => !inline.has(file) && !message.images?.some((image) => image.path === file || image.sourcePath === file))
          .map((file) => (
            <FileChip key={file} path={file} />
          ))}
        {prAction ? (
          <PullRequestActionCard action={prAction} />
        ) : issue ? (
          <IssueCard issue={issue} />
        ) : feedback ? (
          <DesignFeedbackCard
            feedback={feedback}
            chatId={chatId}
            moved={designsMoved}
            renderImages={(numbers) => <Photos message={message} media={media} only={numbers} />}
          />
        ) : commentReply ? (
          <CommentReplyCard reply={commentReply} chatId={chatId} />
        ) : sentComments ? (
          <SentCommentsCard comments={sentComments} message={message} media={media} chatId={chatId} moved={designsMoved} />
        ) : message.answered?.length ? (
          <AnswerCard answered={message.answered} parts={answeredParts} actions={chipActions} />
        ) : (
          !!text &&
          !onlyImageMentions(text, userImages) && (
            <MessageActions text={userText} from="user" onPress={onShowActions}>
              {(openActions, swap) => (
                <View
                  style={{
                    backgroundColor: colors.canvas,
                    borderRadius: radius.sheet,
                    borderCurve: "continuous",
                    paddingVertical: space.lg,
                    paddingHorizontal: space.xl,
                    gap: space.sm,
                    ...(highlighted ? { outlineWidth: 1.5, outlineColor: colors.accent, outlineStyle: "solid" as const } : {}),
                  }}
                >
                  {userSegments.map((segment, at) =>
                    segment.kind === "quote" ? (
                      <SentQuote key={at} text={segment.text} textPx={textPx} />
                    ) : (
                      !!segment.text.trim() && (
                        <View key={at}>
                          {swap(
                            <Text
                              selectable={selectableMessageText}
                              accessibilityLabel={promptAccessibilityLabel(segment.parts, chipActions.chatTitle)}
                              style={{ color: colors.ink, fontSize: textPx, lineHeight }}
                              {...messageActionProps(openActions, editThis, onShowActions)}
                            >
                              {segment.parts.map((part, index) => promptPartNode(part, index, chipActions))}
                            </Text>,
                          )}
                        </View>
                      )
                    ),
                  )}
                </View>
              )}
            </MessageActions>
          )
        )}
        <MessageToolbar visible={actionsVisible} text={userText} message={message} onFork={onFork} onEdit={editThis} align="end" />
      </SendLaunch>
    );
  }
  const marker = linked && message?.role === "assistant" && !run ? reportMarker(linked) : null;
  if (marker && linked)
    return <SubchatMarker marker={marker} chat={linkedHeading(linked).chat} body={text} onOpenChat={onOpenChat} media={savedMedia} basePath={basePath} />;
  return (
    <View style={{ gap: space.xl, paddingVertical: space.md }}>
      {linked && <LinkedHeader context={linked} onOpenChat={onOpenChat} />}
      {reply.setup.map((step) => (
        <ToolRow key={step.id} step={step} live={!!run} waiting={waitingIds.includes(step.id)} onPress={() => openActivity(step.id)} />
      ))}
      <ReplyActivity
        reply={reply}
        text={text}
        steps={allSteps}
        run={run}
        waitingIds={waitingIds}
        openActivity={openActivity}
        media={savedMedia}
        basePath={basePath}
        credits={message?.credits}
        message={message}
      />
      <ViewedImages steps={reply.viewedImages} media={savedMedia} open={open} />
      {reply.images.map((step) => (
        <View key={step.id} style={{ gap: 6 }}>
          <ToolRow step={step} live={!!run} waiting={waitingIds.includes(step.id)} onPress={() => openActivity(step.id)} />
          <GeneratedImage step={step} media={savedMedia} />
        </View>
      ))}
      {reply.desktop.length > 0 && <ComputerUseCard steps={reply.desktop} chatId={chatId} />}
      <ArtifactCards steps={reply.artifacts} chatId={chatId} chosen={designChoice} />
      {!!reply.answer.trim() && selectableReplyText({ text: shownAnswer(reply), streaming: !!run, media: savedMedia, basePath, onShowActions })}
      <MessageToolbar visible={actionsVisible} text={shownAnswer(reply)} message={message} run={run} onFork={onFork} />
      {heartbeats.map((step) => (
        <HeartbeatCard key={step.id} step={step} />
      ))}
      {!!thought && selectableReplyText({ text: thought, tone: "ink2", media: savedMedia, basePath, onShowActions })}
      {!run && message?.outcome === "cancelled" && <Text style={styles.muted}>Turn stopped</Text>}
      {limit && message && (
        <UsageLimitCard
          limit={limit}
          notice={limitReply(message).notice}
          sessionId={message.session_id}
          projectPath={limitProjectPath}
          pending={limitPending}
          sourceMessageId={message.id}
          resumeAvailable={limitResumeAvailable}
          resumeBlocked={limitResumeBlocked}
        />
      )}
      {!run && !limit && message?.outcome === "failed" && <InlineError message="The turn failed. Review the response before trying again." />}
      {!run && !text && !allSteps.length && !message?.outcome && <Text style={styles.muted}>No text response</Text>}
    </View>
  );
});

function selectableReplyText({ key, onShowActions, ...markdown }: ComponentProps<typeof Markdown> & { key?: string }) {
  return (
    <MessageActions key={key} text={markdown.text} markdown onPress={onShowActions}>
      {(openActions, swap) =>
        swap(
          <Markdown
            {...markdown}
            selectable={selectableMessageText}
            onShowActions={onShowActions}
            messageActions={messageActionProps(openActions, undefined, onShowActions)}
          />,
        )
      }
    </MessageActions>
  );
}

/** A Chat's reply row: the reply, or the one-line Pebble note autopilot leaves when it answers for the owner. */
// The user's own typed message, shown as a bubble (not a design feedback or page comments card), once its turn is saved.
function userCards(message: ChatMessage | undefined, text: string) {
  if (message?.role !== "user") return { feedback: null, commentReply: null, sentComments: null };
  const feedback = parseDesignFeedback(text);
  const commentReply = feedback ? null : parseCommentReply(text);
  if (feedback || commentReply) return { feedback, commentReply, sentComments: null };
  const page = parsePageComments(text);
  const simulator = page ? null : parseSimulatorComments(text);
  return { feedback, commentReply, sentComments: page ? { page } : simulator ? { simulator } : null };
}

type SentComments = { page: ParsedPageComment[] } | { simulator: ParsedSimulatorComment[] };

const captureNames = (comments: SentComments | null) =>
  comments && "simulator" in comments ? comments.simulator.map((comment) => simulatorCommentImageName(comment.id)) : undefined;

function SentCommentsCard({
  comments,
  message,
  media,
  chatId,
  moved,
}: {
  comments: SentComments;
  message: ChatMessage;
  media: MediaSource;
  chatId?: string;
  moved?: number;
}) {
  if ("page" in comments) return <PageCommentsCard comments={comments.page} chatId={chatId} moved={moved} />;
  const number = (id: string) => (message.images ?? []).findIndex((image) => image.name === simulatorCommentImageName(id)) + 1;
  return (
    <SimulatorCommentsCard comments={comments.simulator} renderCapture={(comment) => <Photos message={message} media={media} only={[number(comment.id)]} />} />
  );
}

function editAction(onEdit: ChatReplyProps["onEdit"], message: ChatMessage | undefined, run: AgentRun | undefined, cards: unknown[]) {
  return onEdit && message && !run && canEditMessage(message) && !cards.some(Boolean) ? () => onEdit(message.id) : undefined;
}

export const ChatRow = memo(function ChatRow({ onSelectActions, ...props }: ChatReplyProps & { onSelectActions?: (id: string | number) => void }) {
  const { message } = props;
  const actionId = message?.clientMessageId ?? message?.id;
  const showActions = useCallback(() => {
    if (actionId !== undefined) onSelectActions?.(actionId);
  }, [actionId, onSelectActions]);
  if (message && isOrchestratorAnswer(message)) return <OrchestratorAnswerLine summaries={message.context.summaries ?? [message.context.summary]} />;
  if (!message || !onSelectActions) return <ChatReply {...props} />;
  return (
    <Pressable accessible={false} onPress={showActions}>
      <ChatReply {...props} onShowActions={showActions} />
    </Pressable>
  );
}, sameRenderValues);
