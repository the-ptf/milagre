import { isDirectRun } from "@milagre/shared/direct-run";
import { useState } from "react";
import { ArrowLeft01Icon, ArrowRight01Icon, BubbleChatIcon, Cancel01Icon, InformationCircleIcon } from "@hugeicons/core-free-icons";
import { ORCHESTRATOR_MAX_IMAGES, type OrchestratorMessage, type OrchestratorTask, type OrchestratorVideo } from "@milagre/shared/orchestrator";
import { replyLabel, replyQuote, type TaskCard } from "../../lib/orchestrator-board";
import { answerTask, pickTaskProject, sendOrchestratorTask, typingToOrchestrator, useSentPrompts } from "../../lib/orchestrator-store";
import { QuestionOptionRow } from "../agents/ComposerQuestion";
import { QuickPromptBox } from "../QuickPromptBox";
import { Button, IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { ScrollArea } from "../primitives/ScrollArea";
import { CardBody, failedCard, kindIcon, useAnswerQueue } from "./answer-queue";
import type { CardEnv } from "./TaskCards";

export type AnswerQueue = ReturnType<typeof useAnswerQueue>;

function contextOf(card: TaskCard, env: CardEnv): string {
  const { task } = card;
  const asked = task.request ?? task.prompt;
  const where = task.projectPath ? `In ${env.projectName(task.projectPath)}.` : (task.reason.project ?? "No Project yet.");
  return `You asked: ${asked}\n${where}`;
}

function OwnQuestion({ card, env, queue }: { card: TaskCard; env: CardEnv; queue: AnswerQueue }) {
  const { task } = card;
  const options =
    card.kind === "answer"
      ? (task.question?.options ?? []).map((option) => ({ label: option.label, description: option.description, run: () => answerTask(task.id, option.label) }))
      : env.projects.map((project) => ({ label: project.name, description: null, run: () => pickTaskProject(task.id, project.path) }));
  return (
    <>
      <h2 className="px-1 text-15 font-semibold text-ink">{card.detail}</h2>
      {options.length > 0 && (
        <ScrollArea className="mt-1.5 max-h-[min(40vh,280px)]">
          <div role="radiogroup" aria-label={card.detail} className="grid gap-0.5">
            {options.map((option, index) => (
              <QuestionOptionRow
                key={option.label}
                index={index}
                label={option.label}
                description={option.description}
                picked={false}
                disabled={queue.busy}
                onPick={() => queue.act(option.run)}
              />
            ))}
          </div>
        </ScrollArea>
      )}
    </>
  );
}

/** Above the prompt: everything that needs the owner, one at a time, with paging, its context and its Chat. */
function QuestionCard({ queue, env, onOpen, onHide }: { queue: AnswerQueue; env: CardEnv; onOpen: (key: string) => void; onHide: () => void }) {
  const [context, setContext] = useState(false);
  const { card, shown, at } = queue;
  if (!card) return null;
  const own = card.kind === "answer" || card.kind === "pick-project";
  return (
    <section
      key={queue.key}
      aria-label="Needs you"
      data-orchestrator-question
      className="-mx-1 -mt-1 grid grid-cols-[minmax(0,1fr)] gap-1.5 border-b border-line pb-2"
      style={{ animation: `${queue.step < 0 ? "waiting-in-back" : "waiting-in"} var(--duration-base) var(--ease-enter) backwards` }}
    >
      <div className="flex h-6 items-center gap-1 pl-1 text-12 text-ink-3">
        <span className={`flex ${failedCard(card) ? "text-red" : "text-orange"}`}>
          <Icon icon={kindIcon(card)} size={14} />
        </span>
        <span className="min-w-0 flex-1 truncate">{card.task.title}</span>
        {shown.length > 1 && (
          <>
            <IconButton label="Previous" icon={ArrowLeft01Icon} size={24} onClick={() => queue.move(-1)} />
            <span className="tabular-nums">
              {at + 1} of {shown.length}
            </span>
            <IconButton label="Next" icon={ArrowRight01Icon} size={24} onClick={() => queue.move(1)} />
          </>
        )}
        <Button variant="quiet" size={24} onClick={onHide}>
          Hide
        </Button>
      </div>
      {own ? <OwnQuestion card={card} env={env} queue={queue} /> : <CardBody card={card} projects={env.projects} busy={queue.busy} act={queue.act} />}
      <InlineError size={12} className="px-1">
        {queue.error || null}
      </InlineError>
      {context && <p className="px-1 text-12 whitespace-pre-wrap text-ink-2">{contextOf(card, env)}</p>}
      <div className="flex gap-1">
        <Button variant="quiet" size={24} aria-expanded={context} onClick={() => setContext((open) => !open)}>
          <Icon icon={InformationCircleIcon} size={14} />
          {context ? "Less context" : "More context"}
        </Button>
        {card.key && card.kind === "chat" && (
          <Button variant="quiet" size={24} onClick={() => card.key && onOpen(card.key)}>
            <Icon icon={BubbleChatIcon} size={14} />
            Open Chat
          </Button>
        )}
      </div>
    </section>
  );
}

function ReplyBar({ message, name, onClear }: { message: OrchestratorMessage; name: string; onClear: () => void }) {
  return (
    <div data-orchestrator-reply className="flex items-center gap-2">
      <span aria-hidden className="w-0.5 self-stretch rounded-full bg-accent" />
      <span className="grid min-w-0 flex-1">
        <span className="text-12 font-medium text-ink-2">Replying to {replyLabel(message, name)}</span>
        <span className="truncate text-12 text-ink-3">{replyQuote(message)}</span>
      </span>
      <IconButton label="Cancel reply" icon={Cancel01Icon} size={24} onClick={onClear} />
    </div>
  );
}

function HiddenQuestions({ count, onShow }: { count: number; onShow: () => void }) {
  return (
    <div data-orchestrator-hidden-questions className="-mx-1 -mt-1 flex h-6 items-center gap-1 pl-1 text-12 text-ink-3">
      <span className="flex text-orange">
        <Icon icon={InformationCircleIcon} size={14} />
      </span>
      <span className="min-w-0 flex-1 truncate">{count === 1 ? "1 question waiting" : `${count} questions waiting`}</span>
      <Button variant="quiet" size={24} onClick={onShow}>
        Show
      </Button>
    </div>
  );
}

/** The page's prompt: a new message to the Orchestrator, or the typed answer to the question shown above it. */
export function OrchestratorComposer({
  name,
  color,
  queue,
  env,
  size = "compact",
  autoFocus = false,
  focusSignal = 0,
  hidden,
  reply = null,
  onClearReply,
  onHide,
  onShow,
  onOpen,
  onTalk,
}: {
  name: string;
  color: string;
  queue: AnswerQueue;
  env: CardEnv;
  size?: "compact" | "large";
  autoFocus?: boolean;
  focusSignal?: number;
  hidden: boolean;
  reply?: OrchestratorMessage | null;
  onClearReply: () => void;
  onHide: () => void;
  onShow: () => void;
  onOpen: (key: string) => void;
  onTalk?: () => void;
}) {
  const [sent, setSent] = useState(0);
  const history = useSentPrompts();
  const card = hidden ? null : queue.card;
  const waiting = hidden && queue.card ? queue.shown.length : 0;
  const typed = !reply && (card?.kind === "answer" || card?.kind === "pick-project") ? card : null;
  const submit = async (
    text: string,
    images: { id: string; name: string; dataUrl: string }[],
    _withMod: boolean,
    videos: OrchestratorVideo[],
  ): Promise<OrchestratorTask | null> => {
    if (!isDirectRun(text) && typed && videos.length) throw new Error("Send the video as its own message: answer the question above first, or hide it.");
    if (!isDirectRun(text) && typed?.kind === "answer") {
      await queue.send(() => answerTask(typed.task.id, text));
      return null;
    }
    if (!isDirectRun(text) && typed) {
      const project = env.projects.find((entry) => entry.name.toLowerCase() === text.toLowerCase());
      if (!project) throw new Error("Pick one of the Projects above, or type its exact name.");
      await queue.send(() => pickTaskProject(typed.task.id, project.path));
      return null;
    }
    const task = await sendOrchestratorTask(text, images, reply?.id, undefined, videos);
    if (reply) onClearReply();
    return "id" in task ? task : null;
  };
  return (
    <QuickPromptBox<OrchestratorTask | null>
      shape="pill"
      angelo={{ history, onType: typingToOrchestrator }}
      draftKey="angelo"
      voice={{ label: `Talk to ${name}`, color, onTalk }}
      size={size}
      submit={submit}
      video
      maxImages={ORCHESTRATOR_MAX_IMAGES}
      label={`Message ${name}`}
      placeholder={typed?.kind === "answer" ? "Or type your own answer…" : typed ? "Or type the Project's name…" : `Message ${name}…`}
      autoFocus={autoFocus}
      focusSignal={focusSignal + sent}
      onSent={() => setSent((count) => count + 1)}
      onEscape={reply ? onClearReply : undefined}
      header={
        card || waiting || reply ? (
          <>
            {card && <QuestionCard queue={queue} env={env} onOpen={onOpen} onHide={onHide} />}
            {waiting > 0 && <HiddenQuestions count={waiting} onShow={onShow} />}
            {reply && <ReplyBar message={reply} name={name} onClear={onClearReply} />}
          </>
        ) : undefined
      }
    />
  );
}
