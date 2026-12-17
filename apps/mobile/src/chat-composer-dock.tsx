import { useCallback, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { SettleDrag, type SettleActions } from "./settle-drag";
import { Image, Pressable, ScrollView, Text, View, type ViewInstance, type ViewStyle } from "react-native";
import { useOpenFile } from "./panel-page";
import { ArrowUp01Icon, Attachment01Icon, Cancel01Icon, File01Icon, StopIcon, Video01Icon } from "./icon-data";
import type { ChatMessage, ContextUsage, Subagent } from "@milagre/shared/model";
import { compactionContext } from "@milagre/shared/compaction";
import { withAlpha } from "@milagre/shared/themes";
import { NO_PROJECT_LABEL } from "@milagre/shared/chats-home";
import type { ComposerQuote } from "@milagre/shared/prompt-parts";
import { mentionedQuotes, shiftImageMentions, shiftQuoteMentions, type MentionChat, type MentionComputer } from "@milagre/shared/prompt-mentions";
import type { Client, Snapshot } from "./client";
import { useComposer, useComposerDrafts } from "./session";
import { ComposerTray, OfflineTray, type OfflineTrayTarget } from "./offline-tray";
import { useChatWorkSuggestion, WorkSuggestionTray } from "./work-suggestion-tray";
import { BabysitTray } from "./babysit-tray";
import { ComposerGlass } from "./composer-glass";
import { UltracodeGlow } from "./ultracode-glow";
import { QuoteChips } from "./quote-chips";
import { PromptField } from "./prompt-field";
import { useSendStayShortcut } from "./send-stay-shortcut";
import { AgentControls } from "./agent-controls";
import { ContextRing } from "./context-ring";
import { PiStats } from "./pi-stats";
import { ProviderSetupNotice } from "./provider-setup-notice";
import { Icon } from "./icons";
import { DISABLED_OPACITY, IconButton, PageScroll, ProgressRing, PullDown, useStyles } from "./ui";
import { useTheme } from "./theme";
import { lineHeight, radius, space, type } from "./design-tokens";
import { PersistenceNotice } from "./persistence-notice";
import { ProviderUpdatePill, useUpdatePanelRoom } from "./provider-update-notice";
import { AgentsPill, SubchatAsk, type AgentsPanelState } from "./agents-pill";
import { PlanPill, type PlanPanelState } from "./plan-pill";
import { PullRequestAction, PullRequestMerge, PullRequestReview } from "./status-indicators";
import { TerminalChip, terminalPlaces } from "./terminal";
import { PortsChip } from "./ports";
import { DocumentPasteChip, DocumentsChip } from "./chat-documents-chip";
import { SimulatorChip } from "./simulator";
import { QueuedMessages } from "./queued-messages";
import { SubchatWaitingNote } from "./subchat-note";
import { ActivityQuestions } from "./questions";
import { ActivityComposerQuestion } from "./composer-question";
import { asksInComposer, projectQuestionKey } from "@milagre/shared/question-composer";
import { UndoPanel, type CheckpointReview, type UndoIntent } from "./undo-panel";
import type { KnownFiles } from "./file-mentions";
import type { PastedImage } from "./attachment-picker";
import { attachmentUploads, type Attachment } from "./attachments";
import type { MobileModel, TurnPreferences } from "./turn-options";
import type { RunShape } from "./run-shape";
import { armSendLaunch } from "./send-launch-store";
import { DockRoomProvider, useDockRoomSize, type DockPlace } from "./dock-room";

type Project = Snapshot["project"];
type DockChat = NonNullable<Project["state"]["sessions"][number]>;
type PullRequest = Parameters<typeof PullRequestMerge>[0]["pr"];
type Question = RunShape["questions"][number];
type QuestionProps = Parameters<typeof ActivityQuestions>[0];

type DockChipsProps = {
  chat: DockChat | null | undefined;
  chatId: string;
  savedId?: string;
  chatsHomeOpen: boolean;
  agentsPanel: AgentsPanelState;
  messages: ChatMessage[];
  actionPr?: PullRequest;
  actionDisabled: boolean;
  onAction: () => void;
  pr?: PullRequest | null;
  mergeable: boolean;
  openThreads: number;
  onOpenPr: (page?: "threads") => void;
  terminalChatId: string;
  terminalDocks: boolean;
  terminalShown: boolean;
  terminalCount?: number;
  onTerminal: () => void;
  ports: Parameters<typeof PortsChip>[0]["ports"];
  planPanel: PlanPanelState;
  agents: readonly Subagent[];
};

function DockChips(props: DockChipsProps) {
  const { chat, chatId, savedId, chatsHomeOpen, pr } = props;
  const saved = savedId && Number(savedId) > 0;
  const own = chat && !chatsHomeOpen;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      style={{ marginHorizontal: -12, flexGrow: 0 }}
      contentContainerStyle={{ flexGrow: 1, flexDirection: "row", alignItems: "center", paddingHorizontal: 16, gap: 8 }}
    >
      <ProviderUpdatePill />
      {props.actionPr && own && <PullRequestAction pr={props.actionPr} disabled={props.actionDisabled} onRun={props.onAction} />}
      {props.mergeable && own && pr && <PullRequestMerge pr={pr} onOpen={() => props.onOpenPr()} />}
      {own && pr && props.openThreads > 0 && <PullRequestReview count={props.openThreads} onOpen={() => props.onOpenPr("threads")} />}
      <View style={{ flex: 1 }} />
      {saved && chat && !chat.archived && !props.terminalShown && (
        <TerminalChip
          key={`terminal-${props.terminalChatId}`}
          chatId={props.terminalChatId}
          places={terminalPlaces(chat)}
          onOpen={props.terminalDocks ? props.onTerminal : undefined}
          docked={props.terminalDocks ? props.terminalShown : undefined}
          liveCount={props.terminalCount}
        />
      )}
      {saved && <DocumentsChip key={`documents-${chatId}`} chatId={chatId} chat={chat} />}
      {saved && <PortsChip key={`ports-${chatId}`} chatId={chatId} ports={props.ports} />}
      <PlanPill panel={props.planPanel} />
      {saved && <SimulatorChip key={chatId} chatId={chatId} />}
      {own && <AgentsPill panel={props.agentsPanel} messages={props.messages} agents={props.agents} provider={chat?.provider} />}
    </ScrollView>
  );
}

function AttachmentStrip({ chatId, attachments, disabled }: { chatId: string; attachments: Attachment[]; disabled: boolean }) {
  return (
    <PageScroll horizontal contentContainerStyle={{ padding: 4, paddingBottom: 4, gap: 8 }}>
      {attachments.map((item) => (
        <AttachmentTile
          key={item.id}
          chatId={chatId}
          item={item}
          imageIndex={item.image ? attachments.filter((attachment) => attachment.image).indexOf(item) + 1 : 0}
          disabled={disabled}
        />
      ))}
    </PageScroll>
  );
}

const MB = 1024 * 1024;
const megabytes = (bytes: number, total: number) => (bytes / MB).toFixed(total < 10 * MB ? 1 : 0);

function AttachmentTile({ chatId, item, imageIndex, disabled }: { chatId: string; item: Attachment; imageIndex: number; disabled: boolean }) {
  const { colors } = useTheme();
  const openFile = useOpenFile();
  const styles = useStyles();
  const composer = useComposer();
  const upload = useSyncExternalStore(attachmentUploads.subscribe, () => attachmentUploads.progress(item.id));
  const percent = upload?.totalBytes ? Math.min(100, Math.round((upload.sentBytes / upload.totalBytes) * 100)) : 0;
  const ring = upload && (
    <ProgressRing
      size={30}
      stroke={2.5}
      progress={percent / 100}
      accessibilityLabel={`Uploading ${item.name}`}
      valueText={`${megabytes(upload.sentBytes, upload.totalBytes)} of ${megabytes(upload.totalBytes, upload.totalBytes)} MB`}
    >
      {!item.image && <Icon icon={item.video ? Video01Icon : File01Icon} tone="ink2" size={16} />}
    </ProgressRing>
  );
  const details = (
    <View style={{ flexShrink: 1, paddingLeft: space.sm, paddingVertical: space.sm, gap: space.xxs }}>
      <Text numberOfLines={1} style={[styles.label, { flexShrink: 1 }]}>
        {item.image ? `#${imageIndex} ${item.name}` : item.name}
      </Text>
      {upload && <Text style={[styles.caption, { fontVariant: ["tabular-nums"] }]}>{`Uploading ${percent}%`}</Text>}
    </View>
  );
  return (
    <View
      style={{
        backgroundColor: colors.field,
        borderRadius: radius.card,
        borderCurve: "continuous",
        paddingLeft: item.image ? 4 : space.md,
        flexDirection: "row",
        alignItems: "center",
        maxWidth: 220,
      }}
    >
      {item.image ? (
        <>
          <View>
            <Image source={{ uri: item.uri }} accessibilityLabel={item.name} style={{ width: 44, height: 44, borderRadius: radius.control }} />
            {ring && (
              <View
                style={{
                  position: "absolute",
                  inset: 0,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: radius.control,
                  backgroundColor: withAlpha(colors.field, 0.6),
                }}
              >
                {ring}
              </View>
            )}
          </View>
          {details}
        </>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Preview ${item.name}`}
          onPress={() => openFile(item.path ? { path: item.path } : { uri: item.uri, name: item.name })}
          style={{ flexDirection: "row", alignItems: "center", flexShrink: 1 }}
        >
          {ring ?? <Icon icon={item.video ? Video01Icon : File01Icon} tone="ink2" size={18} />}
          {details}
        </Pressable>
      )}
      <IconButton
        label={upload ? `Cancel uploading ${item.name}` : `Remove ${item.name}`}
        icon={Cancel01Icon}
        size={32}
        disabled={disabled}
        onPress={() => {
          attachmentUploads.cancel(item.id);
          composer.setAttachments((currentAttachments) => ({
            ...currentAttachments,
            [chatId]: (currentAttachments[chatId] || []).filter((attachment) => attachment.id !== item.id),
          }));
          if (imageIndex > 0) {
            composer.setDrafts((current) => ({
              ...current,
              [chatId]: shiftImageMentions(current[chatId] || "", imageIndex),
            }));
          }
        }}
      />
    </View>
  );
}

type ComposerControlsProps = {
  attachDisabled: boolean;
  onPick: (kind: "photos" | "camera" | "files" | "paste") => void;
  compactButton: ReactNode;
  model: MobileModel;
  preferences: TurnPreferences;
  onModel: () => void;
  quietContext: boolean;
  compactionFeedback: { percent: number; freed: string } | null;
  contextUsage?: ContextUsage;
  showContextSize: boolean;
  compactWarning: boolean;
  canCompact: boolean;
  threshold: number;
  onContext?: () => void;
  /** The compact composer's pieces: the attach menu before the prompt, the model after it, and the context controls once it opens. */
  part?: "attach" | "model" | "trailing";
};

function ComposerControls(props: ComposerControlsProps) {
  const { colors } = useTheme();
  const { attachDisabled, compactButton, quietContext, compactionFeedback } = props;
  const local = props.model.provider === "pi" && Boolean(props.model.local);
  const contextUsage = props.contextUsage ?? (local && props.model.contextWindow ? { used: 0, size: props.model.contextWindow } : undefined);
  const attach = (
    <PullDown
      label="Attach photos or files"
      nativeTrigger={{ systemImage: "paperclip", image: "attachment", iconSize: 18, disabled: attachDisabled }}
      sections={[
        {
          items: [
            { id: "photos", title: "Photo Library", systemImage: "photo.on.rectangle", disabled: attachDisabled },
            { id: "camera", title: "Take Photo", systemImage: "camera", disabled: attachDisabled },
            { id: "files", title: "Choose Files", systemImage: "folder", disabled: attachDisabled },
            { id: "paste", title: "Paste image", systemImage: "doc.on.clipboard", disabled: attachDisabled },
          ],
        },
      ]}
      onSelect={(kind) => props.onPick(kind as "photos" | "camera" | "files" | "paste")}
    >
      <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", opacity: attachDisabled ? DISABLED_OPACITY.control : 1 }}>
        <Icon icon={Attachment01Icon} tone="ink2" size={18} />
      </View>
    </PullDown>
  );
  const model = (
    <AgentControls
      compact={Boolean(compactButton) || Boolean(props.part)}
      model={props.model}
      effort={props.preferences.effort}
      fastMode={props.preferences.fastMode}
      ultracode={props.preferences.ultracode}
      onToggle={props.onModel}
    />
  );
  if (props.part === "attach") return attach;
  if (props.part === "model") return model;
  const context =
    !quietContext && compactionFeedback ? (
      <Text
        accessibilityRole="text"
        accessibilityLiveRegion="polite"
        style={{ fontSize: type.caption1, lineHeight: lineHeight.caption1, color: colors.greenInk, paddingHorizontal: 8 }}
      >
        ✓ {compactionFeedback.percent}% · {compactionFeedback.freed} freed
      </Text>
    ) : (
      !quietContext &&
      (compactButton || ((props.showContextSize || local) && contextUsage && contextUsage.size > 0)) && (
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          {props.compactWarning && (
            <View
              pointerEvents="none"
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: "50%",
                height: 34,
                transform: [{ translateY: -17 }],
                borderRadius: radius.full,
                backgroundColor: colors.orangeTint,
              }}
            />
          )}
          {compactButton}
          {contextUsage && contextUsage.size > 0 && props.onContext && (
            <ContextRing
              {...contextUsage}
              canCompact={props.canCompact}
              threshold={props.threshold}
              showSize={props.showContextSize || local}
              onPress={props.onContext}
            />
          )}
        </View>
      )
    );
  if (props.part === "trailing")
    return (
      <>
        {model}
        {context}
      </>
    );
  return (
    <>
      {attach}
      {model}
      <View style={{ flex: 1 }} />
      {context}
    </>
  );
}

type DraftComposerProps = {
  renderTray: (surface: ReactNode, suggestions?: ReactNode) => ReactNode;
  chatId: string;
  fieldKey: string;
  start: boolean;
  ultracodeOn: boolean;
  picking: boolean;
  busy: boolean;
  sendBlocked: boolean;
  running: boolean;
  offline: boolean;
  actionBusy: boolean;
  sendLabel: string;
  chats: readonly MentionChat[];
  computers: readonly MentionComputer[];
  currentId?: number;
  client: Client;
  projectPath: string;
  skillScope?: string;
  suggestion?: string;
  chatTitle: string;
  provider: string;
  onImagePaste: (image: PastedImage) => void;
  known: KnownFiles;
  onMention?: (path: string) => void;
  commands: { name: string; description: string }[];
  placeholder?: string;
  focusRequest: number;
  onSend: () => void;
  onSendStay?: () => void;
  onStop: () => void;
  onFocus: () => void;
  onBlur: () => void;
  onTouchStart: () => void;
  controls: ReactNode;
  compactControls: { attach: ReactNode; model: ReactNode; trailing: ReactNode };
  documentChat?: { archived?: boolean; readOnlyReason?: string } | null;
};

const NO_QUOTES: ComposerQuote[] = [];
/** The compact row's height with an empty prompt, shared by every Chat; 0 until one has been laid out empty. */
let oneRowHeight = 0;
const NO_ATTACHMENTS: Attachment[] = [];
const NO_CHATS: ReadonlySet<string> = new Set();

function DraftComposer(props: DraftComposerProps) {
  const { colors, settings } = useTheme();
  const composer = useComposer();
  const held = useComposerDrafts();
  const { chatId, start, ultracodeOn, picking, busy, running, offline } = props;
  const draft = held.drafts[chatId] || "";
  const quotes = held.quotes[chatId] || NO_QUOTES;
  const attachments = held.attachments[chatId] || NO_ATTACHMENTS;
  const empty = !draft.trim() && !attachments.length;
  const uploading = useSyncExternalStore(attachmentUploads.subscribe, () => attachmentUploads.pending(attachments));
  const sendDisabled = props.sendBlocked || empty || (uploading && !offline);
  const focused = useRef(false);
  const field = useRef<ViewInstance>(null);
  const send = () => {
    if (start) armSendLaunch(field);
    props.onSend();
  };
  const sendStay = start && !sendDisabled ? props.onSendStay : undefined;
  const [grownChats, setGrownChats] = useState<ReadonlySet<string>>(NO_CHATS);
  const grown = grownChats.has(chatId);
  const setGrown = (open: boolean) =>
    setGrownChats((current) => {
      const next = new Set(current);
      if (open) next.add(chatId);
      else next.delete(chatId);
      return next;
    });
  if (grown && !draft) setGrown(false);
  const compact = settings.composer === "compact";
  const outlined = start || ultracodeOn;
  useSendStayShortcut(sendStay, () => focused.current);
  const renderSurface = (content: ReactNode, suggestions: ReactNode) =>
    props.renderTray(
      <View
        ref={field}
        style={{
          backgroundColor: start ? colors.surface : "transparent",
          borderWidth: outlined ? 1 : 0,
          borderColor: start ? colors.lineStrong : colors.line,
          borderRadius: radius.composer,
          borderCurve: "continuous",
          padding: space.md,
          paddingBottom: space.sm,
          gap: 4,
          // oxlint-disable-next-line milagre-design/shadow-token -- Ultracode's purple glow is brand artwork, not an elevation
          boxShadow: ultracodeOn ? `0 4px 22px ${colors.purple}47` : start ? undefined : colors.shadowRaised,
        }}
      >
        {!start && <ComposerGlass radius={radius.composer} />}
        {ultracodeOn && <UltracodeGlow radius={radius.composer} />}
        <QuoteChips
          quotes={quotes}
          named={mentionedQuotes(draft, quotes.length)}
          disabled={busy}
          onRemove={(index) => {
            composer.setQuotes((current) => ({ ...current, [chatId]: quotes.filter((_, at) => at !== index - 1) }));
            composer.setDrafts((current) => ({ ...current, [chatId]: shiftQuoteMentions(draft, index) }));
          }}
        />
        {props.documentChat && <DocumentPasteChip chatId={chatId} chat={props.documentChat} draft={draft} />}
        {!!attachments.length && <AttachmentStrip chatId={chatId} attachments={attachments} disabled={busy || picking} />}
        {content}
      </View>,
      suggestions,
    );
  return (
    <PromptField
      // A draft keeps its native text input when its computer or Project changes, preserving
      // keyboard focus and the caret. Saved Chats still get an input of their own.
      key={props.fieldKey}
      chats={props.chats}
      computers={props.computers}
      currentId={props.currentId}
      client={props.client}
      projectPath={props.projectPath}
      skillScope={props.skillScope}
      draft={draft}
      suggestion={attachments.length ? undefined : props.suggestion}
      onAcceptSuggestion={(text) => composer.setDrafts((current) => (current[chatId] ? current : { ...current, [chatId]: text }))}
      chatTitle={props.chatTitle}
      provider={props.provider}
      attachmentNames={attachments.map((item) => item.name)}
      quoteTexts={quotes.map((quote) => quote.text)}
      quotes={quotes.length}
      images={attachments.filter((item) => item.image).length}
      onImagePaste={props.onImagePaste}
      known={props.known}
      onMention={props.onMention}
      commands={props.commands}
      placeholder={props.placeholder}
      onSubmit={() => {
        if (!sendDisabled) send();
      }}
      onFocus={() => {
        focused.current = true;
        props.onFocus();
      }}
      onBlur={() => {
        focused.current = false;
        props.onBlur();
      }}
      focusRequest={props.focusRequest}
      onTouchStart={props.onTouchStart}
      onChangeText={(value) => composer.setDrafts((current) => ({ ...current, [chatId]: value }))}
      renderSurface={renderSurface}
      pill={
        compact
          ? {
              leading: props.compactControls.attach,
              renderTrailing: (mic) => actions(grown ? props.compactControls.trailing : props.compactControls.model, mic),
              stacked: grown,
              onRowHeight: (height) => {
                if (!draft) oneRowHeight = height;
                else if (!grown && (!oneRowHeight || height > oneRowHeight + 4)) setGrown(true);
              },
            }
          : undefined
      }
      renderControls={(mic) => (compact ? null : actions(props.controls, mic))}
    />
  );

  function actions(controls: ReactNode, mic: ReactNode) {
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
        {controls}
        {mic}
        {running && !offline && empty && <IconButton label="Stop agent" icon={StopIcon} filled size={36} disabled={props.actionBusy} onPress={props.onStop} />}
        {(offline || !running || !empty) && (
          <IconButton
            label={props.sendLabel}
            icon={ArrowUp01Icon}
            filled
            size={36}
            loading={busy}
            disabled={sendDisabled}
            onPress={send}
            onLongPress={sendStay}
            longPressLabel="Start in a new worktree, stay here"
          />
        )}
      </View>
    );
  }
}

type ChatComposerDockProps = {
  column: ViewStyle;
  /** The dock never grows past the room between the header and the keyboard. */
  place: DockPlace;
  onHeight: (height: number) => void;
  client: Client;
  project: Project;
  chat: DockChat | null | undefined;
  chatId: string;
  chatsHomeOpen: boolean;
  disconnected: boolean;
  agentsPanel: AgentsPanelState;
  messages: ChatMessage[];
  onOpenChat: (chatKey: string) => void;
  question?: Question;
  answering: boolean;
  chips: Omit<DockChipsProps, "chat" | "chatId" | "chatsHomeOpen" | "agentsPanel" | "messages">;
  running: boolean;
  canSteer: boolean;
  actionBusy: boolean;
  onQueueSend: (id: string) => void;
  onQueueRemove: (id: string) => void;
  waiting?: Parameters<typeof SubchatWaitingNote>[0]["note"] | null;
  approvals: ReactNode;
  sessionId: number;
  dictationChat: QuestionProps["dictationChat"];
  onAnswer: QuestionProps["submit"];
  undo: CheckpointReview;
  undoIntent: UndoIntent;
  onOpenUndoFile?: Parameters<typeof UndoPanel>[0]["onOpenFile"];
  btw?: ReactNode;
  /** The card for a sent message being edited, above the composer. */
  editing?: ReactNode;
  start: boolean;
  trayTarget: OfflineTrayTarget;
  tray: ReactNode;
  composer: Omit<DraftComposerProps, "chatId" | "start" | "controls" | "compactControls" | "renderTray">;
  controls: ComposerControlsProps;
  settle?: SettleActions;
};

function QuestionInComposer({
  client,
  project,
  question,
  ...props
}: Pick<ChatComposerDockProps, "client" | "project" | "sessionId" | "actionBusy" | "onAnswer" | "composer"> & { question: Question }) {
  const { composer } = props;
  return (
    <ActivityComposerQuestion
      key={projectQuestionKey(client.url, project.path, props.sessionId, question.requestId)}
      hostId={client.url}
      projectPath={project.path}
      sessionId={props.sessionId}
      request={question}
      busy={props.actionBusy}
      submit={props.onAnswer}
      field={{
        client,
        projectPath: composer.projectPath,
        skillScope: composer.skillScope,
        chats: composer.chats,
        computers: composer.computers,
        currentId: composer.currentId,
        known: composer.known,
        onMention: composer.onMention,
        commands: composer.commands,
        chatTitle: composer.chatTitle,
        provider: composer.provider,
        focusRequest: composer.focusRequest,
        onFocus: composer.onFocus,
        onBlur: composer.onBlur,
        onTouchStart: composer.onTouchStart,
      }}
    />
  );
}

export function ChatComposerDock({ onHeight, column, place, ...props }: ChatComposerDockProps) {
  const room = useDockRoomSize(place);
  const { client, project, chat, chatId, chatsHomeOpen, question, answering } = props;
  const updateRoom = useUpdatePanelRoom();
  const { attachRoom: planRoom } = props.chips.planPanel;
  const { attachRoom: agentsRoom } = props.agentsPanel;
  const attachRoom = useCallback(
    (node: ViewInstance | null) => {
      planRoom(node);
      agentsRoom(node);
      updateRoom?.(node);
    },
    [planRoom, agentsRoom, updateRoom],
  );
  const asking = !question || answering;
  const inComposer = question && !answering && asksInComposer(question) ? question : undefined;
  const queued = chat?.queued?.filter((item) => !compactionContext(item) || chat.queueHeld) ?? [];
  const ledge = (
    <>
      {props.tray}
      <QueuedMessages
        items={queued}
        held={Boolean(chat?.queueHeld)}
        running={props.running}
        canSteer={props.canSteer}
        disabled={props.actionBusy}
        onSendNow={props.onQueueSend}
        onRemove={props.onQueueRemove}
      />
      <OfflineTray target={props.trayTarget} chip={!props.start} />
    </>
  );
  const { settle, start, trayTarget } = props;
  const activeChat = chat && !chat.archived && !start;
  const workSuggestion = useChatWorkSuggestion(activeChat ? client : null, chatId);
  const hasQueued = queued.length > 0;
  const renderTray = (surface: ReactNode, suggestions?: ReactNode) => (
    <SettleDrag actions={settle} scrollSuggestions={!!suggestions}>
      <ComposerTray
        start={start}
        target={trayTarget}
        queued={hasQueued}
        ledge={
          <>
            {ledge}
            {activeChat && !question && !suggestions && !trayTarget.offline && (
              <>
                <BabysitTray key={`babysit:${chatId}`} client={client} chatId={chatId} />
                <WorkSuggestionTray key={chatId} suggestion={workSuggestion} />
              </>
            )}
          </>
        }
        suggestions={suggestions}
      >
        {surface}
      </ComposerTray>
    </SettleDrag>
  );
  return (
    <DockRoomProvider value={room}>
      <View
        ref={attachRoom}
        collapsable={false}
        onLayout={({ nativeEvent }) => onHeight(Math.round(nativeEvent.layout.height))}
        style={[column, { paddingHorizontal: 12, paddingTop: 6, paddingBottom: place.padding, gap: 8, maxHeight: room, justifyContent: "flex-end" }]}
      >
        <PersistenceNotice
          key={`${client.url}|${project.path}`}
          client={client}
          scope={project.path}
          name={chatsHomeOpen ? NO_PROJECT_LABEL : project.name}
          failure={project.state.persistence}
          offline={props.disconnected}
        />
        {chat && !chatsHomeOpen && asking && (
          <SubchatAsk panel={props.agentsPanel} messages={props.messages} agents={props.chips.agents} onOpenChat={props.onOpenChat} />
        )}
        {asking && (
          <DockChips {...props.chips} chat={chat} chatId={chatId} chatsHomeOpen={chatsHomeOpen} agentsPanel={props.agentsPanel} messages={props.messages} />
        )}
        {props.waiting && <SubchatWaitingNote note={props.waiting} />}
        {props.approvals}
        {question && !asksInComposer(question) && (
          <View style={answering ? { display: "none" } : undefined}>
            <ActivityQuestions
              hostId={client.url}
              projectPath={project.path}
              sessionId={props.sessionId}
              key={question.requestId}
              request={question}
              busy={props.actionBusy || answering}
              dictationChat={props.dictationChat}
              submit={props.onAnswer}
            />
          </View>
        )}
        {props.btw}
        {props.editing}
        {props.undo.view !== "closed" && chat ? (
          <UndoPanel readOnly={!!chat.readOnlyReason} review={props.undo} intent={props.undoIntent} onOpenFile={props.onOpenUndoFile} />
        ) : (
          (asking || inComposer) && (
            <>
              {asking && !chat?.readOnlyReason && <ProviderSetupNotice provider={props.controls.model.provider} />}
              {inComposer ? (
                renderTray(<QuestionInComposer {...props} question={inComposer} />)
              ) : (
                <DraftComposer
                  {...props.composer}
                  chatId={chatId}
                  start={props.start}
                  controls={<ComposerControls {...props.controls} />}
                  compactControls={{
                    attach: <ComposerControls {...props.controls} part="attach" />,
                    model: <ComposerControls {...props.controls} part="model" />,
                    trailing: <ComposerControls {...props.controls} part="trailing" />,
                  }}
                  documentChat={props.chips.savedId && Number(props.chips.savedId) > 0 ? (chat ?? {}) : null}
                  renderTray={renderTray}
                />
              )}
            </>
          )
        )}
        {asking && props.controls.model.provider === "pi" && <PiStats usage={props.controls.contextUsage} local={Boolean(props.controls.model.local)} />}
      </View>
    </DockRoomProvider>
  );
}
