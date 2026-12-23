import { usePromptFocus } from "./composer/use-prompt-focus";
import { useCompactionFeedback } from "@milagre/shared/use-compaction-feedback";
import { type ComposerQuote } from "@milagre/shared/prompt-parts";
import { MessageSelection } from "./MessageSelection";
import { useQuoteInbox } from "../lib/quote-inbox";
import { compactionContext } from "@milagre/shared/compaction";
import { SubagentTrack } from "./agents/SubagentTrack";
import { UpdatePillSlot } from "./UpdateNotice";
import { BrowserPanel } from "./agents/BrowserPanel";
import { openBrowserTab } from "../lib/browser-panel";
import { SimulatorTrack } from "./agents/SimulatorTrack";
import { useEvent } from "../lib/stable";
import type { MessageDelivery } from "@milagre/shared/queued-messages";
import { chatHistory } from "@milagre/shared/chat-history";
import type { QueuedMessage, Subagent } from "../model";
import { PortTrack } from "./agents/PortTrack";
import { TaskTrack } from "./agents/TaskTrack";
import { DocumentsTrack } from "./documents/DocumentsTrack";
import { useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { loopbackOnlyPorts } from "@milagre/shared/loopback-url";
import { runStatusLabel } from "@milagre/shared/tool-activity";
import { LoopbackPortsContext } from "../lib/ports";
import { BubbleChatIcon, GitMergeIcon, GitPullRequestIcon } from "@hugeicons/core-free-icons";
import { FirstChatStarters } from "./Onboarding";
import { queuedCompaction } from "./composer/queued-compaction";
import { FindBar } from "./FindBar";
import { Notice } from "./Notice";
import { EMPTY_CHAT_MENTIONS } from "./ChatMentions";
import { ScrollArea } from "./primitives/ScrollArea";
import { Button } from "./primitives/Button";
import { ResumeBar } from "./composer/ResumeBar";
import { Icon } from "./primitives/Icon";
import { InlineError } from "./primitives/InlineError";
import { ComposerTrays } from "./composer/ComposerTrays";
import { PromptMenuFrame } from "./composer/PromptMenu";
import { DraftPromptComposer } from "./DraftPromptComposer";
import { ProviderSetupBar } from "./composer/ProviderSetupBar";
import { useFileDrop } from "./composer/use-file-drop";
import { FileDropOverlay } from "./FileDropZone";
import { QueuedMessages } from "./QueuedMessages";
import { NextCheck } from "./routines/NextCheck";
import { NewChatHeading } from "./NewChatHeading";
import { PillSlot, StatusPill } from "./primitives/StatusPill";
import { JumpToBottomPill } from "./composer/JumpToBottomPill";
import { AnimatePresence, LayoutGroup } from "motion/react";
import { RunIndicator } from "./ThinkingIndicator";
import { BackgroundWork } from "./agents/BackgroundWork";
import { backgroundItems } from "@milagre/shared/chat-activity";
import { ChatMarkDotInline } from "./sidebar/ChatMarks";
import { UndoPanel } from "./checkpoints/UndoPanel";
import { headingLayer, newChatLook } from "../lib/new-chat-look";
import { WelcomeSky } from "./WelcomeSky";
import type { ChatsHome } from "@milagre/shared/chats-home";
import { MessageScroller } from "./agents/message-scroller";
import { StepDetailsScope } from "./agents/step-details";
import { useSettings } from "../lib/settings";
import { LoadingMark } from "./StartupSplash";
import { useComposerEdit } from "./composer/use-composer-edit";
import { MessageTranscript } from "./transcript/MessageTranscript";
import { composerRun, useComposerLayout, useNewChatSetup, useUndoFlow } from "./composer/composer-hooks";
import { ReplyProviders, TranscriptContexts, TranscriptSlots } from "./transcript/ChatTranscript";
import { NewChatHeader } from "./NewChatHeader";
import { ComposerFooter } from "./composer/ComposerFooter";
import type { ChatComposerProps } from "./composer/chat-composer-props";
import { PullRequestLinkContext, openPullRequestOnClick } from "./markdown/LinkMenu";
import { useTranscriptSession } from "../lib/composer-session";
import { useRunSteps } from "../lib/agent-runs-store";
import { sideQuestionsBlocked, useSideQuestions } from "./composer/use-side-questions";

const EMPTY_SUBAGENTS: Subagent[] = [];

function composerKeys(
  chatId: string | number,
  projectPath: string,
  isNewChat: boolean,
  offScreen: boolean,
  agentChatId?: string,
  messageScope?: string,
  scrollKey?: number | string,
) {
  const runtimeChat = typeof chatId === "number" && chatId > 0 && projectPath ? (agentChatId ?? `${messageScope ?? projectPath}#${chatId}`) : null;
  const draftKey = scrollKey === undefined ? null : `view:${scrollKey}`;
  const transcriptKey = isNewChat ? null : (agentChatId ?? runtimeChat ?? draftKey);
  const browserChat = !isNewChat ? runtimeChat : null;
  const browserShown = browserChat && !offScreen ? browserChat : null;
  return { runtimeChat, transcriptKey, browserChat, browserShown };
}

function composerSlotClass(placement: "docked" | "centered" | "hidden", ledge: boolean, queued: number) {
  if (placement === "hidden") return "hidden";
  return ledge || queued > 0 ? "relative -mt-3.5" : undefined;
}

function visibleQueue(queue: ChatComposerProps["queue"], isNewChat: boolean) {
  if (!queue || isNewChat) return [];
  return queue.held ? queue.items : queue.items.filter((item) => !compactionContext(item));
}

function ComposerLedge({ children, top = "pt-1" }: { children: ReactNode; top?: "pt-1" | "pt-2" }) {
  return (
    <div className={`relative mx-4 border border-b-0 border-transparent pb-4.5 ${top}`}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-x-px -top-px bottom-0 rounded-t-window border border-b-0 border-line bg-inset [mask-image:linear-gradient(to_bottom,black_calc(100%-0.875rem),transparent_calc(100%-0.875rem))]"
      />
      <div className="relative">{children}</div>
    </div>
  );
}

function NewChatLedge({ shown, offline, children }: { shown: boolean; offline: ReactNode; children: ReactNode }) {
  if (!shown) return null;
  return (
    <ComposerLedge top="pt-2">
      {children}
      {offline}
    </ComposerLedge>
  );
}

function ChatLedge({
  queue,
  items,
  messages,
  disabled,
  tray,
}: {
  queue: ChatComposerProps["queue"];
  items: QueuedMessage[];
  messages: ChatComposerProps["messages"];
  disabled: boolean;
  tray: ReactNode;
}) {
  if (!items.length && !tray) return null;
  const preparing = compactionContext(messages.findLast((message) => compactionContext(message)))?.status === "preparing";
  return (
    <ComposerLedge>
      {queue && items.length > 0 && <QueuedMessages {...queue} canSteer={queue.canSteer && !preparing} items={items} disabled={disabled} />}
      {tray}
    </ComposerLedge>
  );
}

function useLiveSteps(given: ChatComposerProps["streamingSteps"], streamingKey: string | undefined, statusLabel: string | undefined) {
  const live = useRunSteps(given ? undefined : streamingKey);
  const steps = given ?? live;
  return { steps, phase: statusLabel ?? runStatusLabel(steps) };
}

export function ChatComposer({
  mentionContext = EMPTY_CHAT_MENTIONS,
  offlineName,
  reconnectingName,
  offlineTray,
  offScreen = false,
  scopeKind,
  imageDraft,
  projectPath,
  skillScope,
  messageScope,
  scrollKey,
  earlier,
  trimHistory,
  messages,
  loading = false,
  loadError,
  onRetryLoad,
  pendingMessageId,
  store,
  onSend,
  onStop,
  onSettle,
  onCompact,
  pullRequestAction,
  pullRequestReview,
  isSending,
  sendBlocked,
  readOnlyHistory = false,
  streamingKey,
  streamingText,
  streamingSteps: givenSteps,
  subagents = EMPTY_SUBAGENTS,
  backgroundTasks,
  onArchiveFinishedSubagents,
  onArchiveSubagent,
  onStopAdvisor,
  onRetryAdvisor,
  agentsFamily,
  waitingForSubagents = false,
  activity,
  plan,
  contextUsage,
  suggestion,
  ports,
  agentChatId,
  onStopPort,
  waitingStepIds,
  asking = false,
  runModelName,
  sessionProvider,
  runStartedAt,
  statusLabel,
  onOpenLinkedChat,
  onOpenAngelo,
  onOpenAccounts,
  session,
  resume,
  queue,
  models,
  cliStatus,
  onModelPickerOpen,
  onUpdateCli,
  updatingCli,
  selectedModel,
  onModelChange,
  capability,
  capabilityOf,
  effort,
  onEffortChange,
  ultracode,
  onUltracodeChange,
  fastMode,
  onFastModeChange,
  permissionMode,
  onPermissionModeChange,
  onRecommendationSelect,
  approval,
  question,
  approvalHidden = false,
  stepApproval = null,
  newChatProject,
  worktrees,
  selectedWorktreeId,
  onWorktreeChange,
  isolation,
  onIsolationChange,
  branches,
  baseBranch,
  onBaseBranchChange,
  linearActive,
  onStartFromIssue,
  newChatError,
  composerNote,
  onRestoreChat,
  noGit,
  starters,
  findOpen = false,
  findSignal = 0,
  findSeed,
  onFindClose,
  saveNotice,
  notice,
  onDismissNotice,
  onSendDesignMessage,
  onSendPageComments,
  onOpenDiff,
  pullRequestLink,
}: ChatComposerProps) {
  const loopbackPorts = useMemo(() => loopbackOnlyPorts(ports), [ports]);
  const { appearance } = useSettings();
  const root = useRef<HTMLDivElement>(null);
  const chatId = messages[0]?.session_id ?? "new";
  const isNewChat = messages.length === 0 && !loading && !loadError;
  const queued = visibleQueue(queue, isNewChat);
  const { topBandRef, dockRef, captureLaunch } = useComposerLayout(isNewChat, root);
  const reviewPill = !isNewChat && !!pullRequestReview && pullRequestReview.count > 0 && pullRequestReview;
  const setup = useNewChatSetup({ isNewChat, scopeKind, offlineName, newChatProject, projectPath });
  const workingModelName = runModelName ?? selectedModel.name;
  const { steps: streamingSteps, phase } = useLiveSteps(givenSteps, streamingKey, statusLabel);
  const [jumpToBottom, setJumpToBottom] = useState<{ key: string | null | undefined; jump: () => void } | null>(null);
  const [transcriptAtEnd, setTranscriptAtEnd] = useState(true);
  const keys = composerKeys(chatId, projectPath, isNewChat, offScreen, agentChatId, messageScope, scrollKey);
  const { runtimeChat, transcriptKey, browserChat, browserShown } = keys;
  const transcriptSession = useTranscriptSession(session, isSending, onSettle, { chat: runtimeChat, readOnly: readOnlyHistory });
  const { review, undoIntent, onViewCheckpoints, highlightId, setHighlightId, undoable, openUndo, undoTask, previewRecovery } = useUndoFlow({
    runtimeChat,
    isSending,
    readOnlyHistory,
    offlineName,
    store,
    root,
  });
  const focusPrompt = usePromptFocus(root, agentChatId, offScreen);
  const moveDraft = useEvent((key: string, home?: Pick<ChatsHome, "exists">, others?: readonly string[]) => {
    root.current?.querySelector<HTMLElement>("[data-prompt-editor]")?.focus();
    setup.newChatChange?.(key, home, others);
  });
  const compactionFeedback = useCompactionFeedback(messages.findLast(compactionContext), runtimeChat);
  const history = chatHistory(messages);
  const artifactSteps = useMemo(() => (streamingSteps?.length ? [...history.steps, ...streamingSteps] : history.steps), [history.steps, streamingSteps]);
  const { userMessages, promptHistory } = history;

  const addQuotes = useEvent((added: readonly ComposerQuote[]) => {
    store.addQuotes(added);
    focusPrompt(true);
  });
  useQuoteInbox(runtimeChat, addQuotes);
  const sideQuestions = useSideQuestions({
    chatId: runtimeChat,
    blocked: sideQuestionsBlocked(readOnlyHistory, offlineName),
    offScreen,
    model: selectedModel,
    effort,
    store,
    openChat: onOpenLinkedChat,
    quote: addQuotes,
    focus: focusPrompt,
    onUndo: openUndo,
  });

  const editFlow = useComposerEdit({
    messages,
    projectPath,
    store,
    imageDraft,
    selectedModel,
    capability,
    effort,
    permissionMode,
    ultracode,
    fastMode,
    runtimeChat,
    worktreeId: selectedWorktreeId,
    running: isSending,
    readOnly: readOnlyHistory,
    session,
    offlineName,
    onOpenFile: onOpenDiff,
    focus: focusPrompt,
  });
  const send = useEvent((delivery?: MessageDelivery, background?: boolean) => {
    if (editFlow.editing) return void editFlow.send();
    if (sideQuestions.intercept(store.text())) return;
    if (!background) captureLaunch();
    onSend(delivery, background);
  });

  const trayPlacement = isNewChat ? "centered" : review.view === "preview" ? "hidden" : "docked";
  const fileDrop = useFileDrop(imageDraft, store, root);

  return (
    <ReplyProviders
      mentionContext={mentionContext}
      chatId={runtimeChat}
      steps={artifactSteps}
      userMessages={userMessages}
      onSend={onSendDesignMessage}
      followAgent
      subagents={subagents}
      provider={sessionProvider ?? selectedModel.provider}
    >
      <PullRequestLinkContext.Provider value={pullRequestLink}>
        <div
          ref={fileDrop.ref}
          onClickCapture={(event) => openPullRequestOnClick(event, pullRequestLink)}
          className={`relative flex h-full min-h-0 w-full flex-col overflow-visible bg-transparent ${isNewChat ? "group/new-chat isolate justify-center" : ""}`}
        >
          <FileDropOverlay zone={fileDrop.zone} over={fileDrop.over} />
          {!isNewChat && (
            <div
              ref={topBandRef}
              aria-hidden
              className="chat-top-blur pointer-events-none absolute inset-x-0 top-0 z-10 h-[calc(var(--window-chrome-height)+32px)]"
            >
              <div />
            </div>
          )}
          {isNewChat ? !offScreen && <WelcomeSky /> : <div aria-hidden className="chat-edge-band" />}
          {setup.newChatScreen && !offScreen && <div aria-hidden className="min-h-0 flex-1 basis-0" />}
          {!isNewChat && findOpen && onFindClose && <FindBar rootRef={root} focusSignal={findSignal} seed={findSeed} onClose={onFindClose} />}
          {setup.newChatScreen && (
            <div
              className={[
                "chat-gutter relative mx-auto flex w-full max-w-[var(--chat-width)] shrink-0 flex-col items-center px-3 pb-6 group-has-[[data-update-notice]]/new-chat:pb-10",
                headingLayer(setup.headingOpen),
              ]
                .filter(Boolean)
                .join(" ")}
              style={{ animation: "fade-up var(--duration-slow) var(--ease-enter) backwards" }}
            >
              <NewChatHeading
                projectKey={setup.newChatProjectKey}
                projectName={setup.newChatProjectName}
                projectKind={newChatProject?.kind}
                groups={setup.projectGroups}
                noProject={setup.noProjectGroup}
                onProjectChange={setup.newChatChange ? moveDraft : undefined}
                onLinkPick={newChatProject?.onLinkPick}
                onOpenChange={setup.setHeadingOpen}
              />
            </div>
          )}
          {!isNewChat && <MessageSelection container={root} provider={sessionProvider ?? selectedModel.provider} onQuote={(quote) => addQuotes([quote])} />}
          <TranscriptSlots
            activeKey={transcriptKey}
            view={scrollKey}
            messageCount={messages.length}
            element={
              isNewChat ? null : messages.length === 0 && !loadError ? (
                <div className="chat-loading relative flex min-h-0 flex-1 items-center justify-center" role="status" aria-label="Loading Chat">
                  <LoadingMark size={48} />
                </div>
              ) : messages.length === 0 ? (
                <div className="relative flex min-h-0 flex-1 items-center justify-center px-6">
                  <InlineError
                    variant="card"
                    className="w-full max-w-md"
                    action={
                      onRetryLoad && (
                        <Button variant="secondary" size={28} onClick={onRetryLoad}>
                          Try again
                        </Button>
                      )
                    }
                  >
                    Could not load this Chat: {loadError}
                  </InlineError>
                </div>
              ) : (
                <div className="relative flex min-h-0 flex-1 flex-col">
                  <MessageScroller
                    navigation="rail"
                    followOutput
                    smooth
                    busy={isSending}
                    className="min-h-0 flex-1"
                    viewportClassName={`${findOpen ? "pt-12" : "pt-7"} pb-[calc(var(--composer-dock,0px)+16px)]`}
                    contentClassName="min-h-full"
                    autoScrollKey={`${messages.length}-${isSending}-${streamingSteps?.length ?? 0}`}
                    onAtEndChange={setTranscriptAtEnd}
                    onJumpToBottomChange={(jump) =>
                      setJumpToBottom((current) => (jump ? { key: transcriptKey, jump } : current?.key === transcriptKey ? null : current))
                    }
                  >
                    <div
                      data-chat-width={appearance.chatWidth}
                      className="chat-column mx-auto flex min-h-full w-full max-w-[var(--chat-width)] flex-col gap-3 px-3 pt-12 pb-4"
                    >
                      <LoopbackPortsContext.Provider value={loopbackPorts}>
                        <StepDetailsScope scope={messageScope}>
                          <TranscriptContexts mentions={mentionContext} stepApproval={stepApproval} terminalChat={runtimeChat} readOnly={readOnlyHistory}>
                            <MessageTranscript
                              findOpen={findOpen}
                              earlier={earlier}
                              trimHistory={trimHistory}
                              messages={messages}
                              pendingMessageId={pendingMessageId}
                              isSending={isSending}
                              streamingKey={streamingKey}
                              streamingText={streamingText}
                              streamingSteps={streamingSteps}
                              asking={asking}
                              undoable={undoable}
                              undoBlocked={isSending || Boolean(offlineName)}
                              onUndo={runtimeChat && !readOnlyHistory ? undoTask : undefined}
                              onFork={sideQuestions.fork}
                              edit={editFlow.transcript}
                              highlightId={highlightId}
                              onCheckpointPreview={runtimeChat && !readOnlyHistory ? previewRecovery : undefined}
                              waitingStepIds={waitingStepIds}
                              onRecommendationSelect={onRecommendationSelect}
                              onUpdateCli={onUpdateCli}
                              updatingCli={updatingCli}
                              cliStatus={cliStatus}
                              onOpenLinkedChat={onOpenLinkedChat}
                              onOpenAccounts={onOpenAccounts}
                              {...transcriptSession}
                              offlineName={offlineName}
                              models={models}
                            />
                          </TranscriptContexts>
                        </StepDetailsScope>
                      </LoopbackPortsContext.Provider>

                      {approval && (
                        <div data-slot="transcript-card" className={`w-full ${approvalHidden ? "hidden" : ""}`}>
                          {approval}
                        </div>
                      )}
                      {isSending && !stepApproval && !asking && (
                        <RunIndicator
                          run={{ key: streamingKey, text: streamingText, steps: streamingSteps, waitingStepIds, scope: messageScope }}
                          startedAt={runStartedAt}
                          label={phase ?? (waitingForSubagents ? "Waiting on subagents" : `Working with ${workingModelName}`)}
                          showLabel={Boolean(phase)}
                        />
                      )}
                      <BackgroundWork
                        key={runtimeChat}
                        items={backgroundItems({ provider: sessionProvider ?? selectedModel.provider, subagents, backgroundTasks }, ports)}
                        chatKey={runtimeChat}
                        showIndicator={!isSending && activity?.activity === "background"}
                        mark={<ChatMarkDotInline mark="background" failed={false} background={activity?.background ?? 0} />}
                      />
                      {runtimeChat && !isSending && <NextCheck chatKey={runtimeChat} />}
                      {resume && !isSending && <ResumeBar onContinue={resume.onContinue} disabled={sendBlocked} />}
                    </div>
                  </MessageScroller>
                </div>
              )
            }
          />
          <div
            ref={dockRef}
            data-composer-dock
            data-at-end={(!isNewChat && transcriptAtEnd) || undefined}
            className={isNewChat ? "contents" : "pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col pb-[var(--chat-edge-pad,0px)]"}
          >
            <div
              data-chat-width={appearance.chatWidth}
              className={`chat-gutter mx-auto flex w-full max-w-[var(--chat-width)] shrink-0 items-center justify-end gap-2 px-3 transition-[opacity,visibility] duration-fast empty:hidden [&:has(+[data-composer-wrap]_:is([data-picker-panel],[data-work-suggestion]))]:invisible [&:has(+[data-composer-wrap]_:is([data-picker-panel],[data-work-suggestion]))]:opacity-0 ${isNewChat ? "mb-2" : "pointer-events-none relative z-20 mb-3 has-[[data-expanded]]:z-[70] [&>*]:pointer-events-auto"}`}
            >
              <LayoutGroup>
                <AnimatePresence initial={false}>
                  {!isNewChat && pullRequestAction && (
                    <PillSlot key="pr-action" slot="pr-action" className={reviewPill ? "flex" : "mr-auto flex"}>
                      <StatusPill
                        onClick={pullRequestAction.onRun}
                        disabled={sendBlocked || isSending || imageDraft.loading}
                        icon={pullRequestAction.tone === "green" ? GitMergeIcon : GitPullRequestIcon}
                        label={pullRequestAction.label}
                        tone={pullRequestAction.tone}
                        className="font-medium"
                      />
                    </PillSlot>
                  )}
                  {reviewPill && (
                    <PillSlot key="pr-review" slot="pr-review" className="mr-auto flex">
                      <StatusPill
                        data-review-pill
                        onClick={reviewPill.onOpen}
                        leading={
                          <>
                            <Icon icon={BubbleChatIcon} size={12} />
                            <span className="font-medium text-ink tabular-nums">{reviewPill.count}</span>
                          </>
                        }
                        label={reviewPill.count === 1 ? "review comment" : "review comments"}
                        tone="ink"
                      />
                    </PillSlot>
                  )}
                </AnimatePresence>
                <PortTrack
                  key={`ports-${messages[0]?.session_id ?? "new"}`}
                  ports={ports}
                  onStop={onStopPort}
                  onOpen={browserChat ? (url) => openBrowserTab(browserChat, url) : undefined}
                />
                <DocumentsTrack chatId={runtimeChat} hidden={isNewChat} readOnly={readOnlyHistory} onClosed={focusPrompt} />
                <TaskTrack key={`tasks-${messages[0]?.session_id ?? "new"}`} plan={plan} />
                {!isNewChat && runtimeChat && <SimulatorTrack key={`simulator-${runtimeChat}`} chatId={runtimeChat} onSendComments={onSendPageComments} />}
                {browserShown && (
                  <BrowserPanel
                    key={`browser-panel-${browserShown}`}
                    chatKey={browserShown}
                    viewerChatId={agentChatId}
                    ports={ports ?? []}
                    onSendComments={onSendPageComments}
                  />
                )}
                <SubagentTrack
                  key={chatId}
                  chatKey={runtimeChat}
                  agents={subagents}
                  provider={sessionProvider ?? selectedModel.provider}
                  onArchiveFinished={onArchiveFinishedSubagents}
                  onArchive={onArchiveSubagent}
                  onStop={onStopAdvisor}
                  onRetry={onRetryAdvisor}
                  family={agentsFamily}
                  messages={messages}
                />
                <JumpToBottomPill key={`jump-${transcriptKey}`} jump={!isNewChat && jumpToBottom?.key === transcriptKey ? jumpToBottom.jump : undefined} />
              </LayoutGroup>
            </div>

            <div
              data-chat-width={appearance.chatWidth}
              data-composer-wrap
              className={`group/composer-wrap chat-gutter relative mx-auto w-full max-w-[var(--chat-width)] shrink-0 p-1.5 ${isNewChat ? "" : "pointer-events-auto z-20 -mt-1.5"}`}
            >
              <UpdatePillSlot className={`bottom-full group-has-[[data-model-picker]]/composer-wrap:[&>*]:hidden ${isNewChat ? "mb-2" : "mb-1.5"}`} />
              {sideQuestions.overlay}
              {isNewChat && starters && starters.length > 0 && <FirstChatStarters starters={starters} />}
              {saveNotice}
              {notice && <Notice onDismiss={onDismissNotice}>{notice}</Notice>}
              <ProviderSetupBar
                provider={selectedModel.provider}
                cliStatus={cliStatus}
                onOpenAccounts={onOpenAccounts}
                onCheckAgain={onModelPickerOpen}
                onInstall={onUpdateCli}
                installing={updatingCli === selectedModel.provider}
                readOnly={readOnlyHistory}
                previewing={review.view === "preview"}
                asking={Boolean(question)}
              />
              <PromptMenuFrame
                placement={trayPlacement}
                data-composer-tray={setup.newChatScreen || undefined}
                data-offline-composer={(!setup.newChatScreen && offlineTray) || undefined}
              >
                {browserShown && (
                  <ComposerTrays
                    key={browserShown}
                    source={browserShown}
                    hidden={Boolean(readOnlyHistory || offlineName || question || approval || review.view !== "closed")}
                    onOpenChat={onOpenLinkedChat}
                    onOpenAngelo={onOpenAngelo}
                  />
                )}
                {approval && (isNewChat || messages.length === 0) && (
                  <ScrollArea className={`mb-2 max-h-[60cqh] w-full ${approvalHidden ? "hidden" : ""}`}>{approval}</ScrollArea>
                )}
                <NewChatLedge shown={setup.newChatScreen} offline={offlineTray}>
                  <NewChatHeader
                    worktrees={worktrees}
                    selectedWorktreeId={selectedWorktreeId}
                    onWorktreeChange={onWorktreeChange}
                    isolation={isolation}
                    onIsolationChange={onIsolationChange}
                    branches={branches}
                    baseBranch={baseBranch}
                    onBaseBranchChange={onBaseBranchChange}
                    linearActive={linearActive}
                    onStartFromIssue={onStartFromIssue}
                    noGit={noGit}
                    chats={setup.chatsDraft}
                    link={setup.newChatLink}
                    copies={setup.projectCopies}
                    currentKey={setup.newChatProjectKey}
                    onComputerChange={setup.changeComputer}
                  />
                </NewChatLedge>
                {review.view !== "closed" && !isNewChat && (
                  <UndoPanel
                    readOnly={readOnlyHistory}
                    review={review}
                    intent={undoIntent}
                    onHighlight={setHighlightId}
                    onOpenFile={onOpenDiff}
                    onClosed={focusPrompt}
                  />
                )}
                {!isNewChat && editFlow.card}
                <ChatLedge queue={queue} items={queued} messages={messages} disabled={sendBlocked} tray={!setup.newChatScreen && offlineTray} />
                <div className={composerSlotClass(trayPlacement, setup.newChatScreen || Boolean(offlineTray), queued.length)}>
                  <DraftPromptComposer
                    store={store}
                    question={question}
                    offlineName={offlineName}
                    reconnectingName={reconnectingName}
                    imageDraft={imageDraft}
                    projectPath={projectPath}
                    skillScope={skillScope}
                    accountScope={messageScope ?? projectPath}
                    history={promptHistory}
                    onSend={send}
                    canUndo={Boolean(runtimeChat) && !readOnlyHistory}
                    onStop={onStop}
                    onCompact={onCompact}
                    compactionFeedback={compactionFeedback}
                    {...queuedCompaction(messages, queue)}
                    {...editFlow.composer(sendBlocked)}
                    {...composerRun(session, sessionProvider)}
                    suggestion={!approval && !asking && (!activity || activity.activity === "idle") ? suggestion : undefined}
                    models={models}
                    cliStatus={cliStatus}
                    onModelPickerOpen={onModelPickerOpen}
                    onUpdateCli={onUpdateCli}
                    updatingCli={updatingCli}
                    selectedModel={selectedModel}
                    onModelChange={onModelChange}
                    capability={capability}
                    capabilityOf={capabilityOf}
                    effort={effort}
                    onEffortChange={onEffortChange}
                    ultracode={ultracode}
                    onUltracodeChange={onUltracodeChange}
                    fastMode={fastMode}
                    onFastModeChange={onFastModeChange}
                    permissionMode={permissionMode}
                    onPermissionModeChange={onPermissionModeChange}
                    contextUsage={contextUsage}
                    placeholder={setup.chatsDraft && isNewChat ? newChatLook("chats").placeholder : undefined}
                  />
                </div>
              </PromptMenuFrame>
              <InlineError size={12} className="mt-2 px-1">
                {newChatError}
              </InlineError>
              <ComposerFooter onViewCheckpoints={onViewCheckpoints} note={composerNote} onRestore={onRestoreChat} />
            </div>
          </div>
          {setup.newChatScreen && !offScreen && <div className="flex-1 basis-0" />}
        </div>
      </PullRequestLinkContext.Provider>
    </ReplyProviders>
  );
}
