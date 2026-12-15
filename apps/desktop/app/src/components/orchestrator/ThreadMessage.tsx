import { useEffect, useState, type ReactNode } from "react";
import { Alert02Icon, GitMergeIcon, GitPullRequestIcon, Image01Icon, PlayIcon, Tick02Icon, ViewIcon } from "@hugeicons/core-free-icons";
import type { OrchestratorMessage, OrchestratorTask } from "@milagre/shared/orchestrator";
import { leadingSkill, startLabel } from "@milagre/shared/orchestrator-thread";
import { providerName } from "@milagre/shared/providers";
import type { ImageAttachment } from "../../model";
import type { TaskCard } from "../../lib/orchestrator-board";
import { reactToMessage, readMessageImages } from "../../lib/orchestrator-store";
import { showToast } from "../../lib/toast";
import { Attachments } from "../Attachments";
import { PromptText } from "../PromptText";
import { modelName } from "../../lib/orchestrator-names";
import { Button } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { SpinnerRing } from "../primitives/SpinnerRing";
import { failedCard } from "./answer-queue";
import { ANGELO_COLUMN, BUBBLE, BriefCard } from "./BriefCard";
import { BulkActions, PullRequestAction, ReplyCards, SourceChips } from "./ReplyCards";
import { IdeaMessage } from "./IdeaMessage";
import { Replyable } from "./Replyable";
import { VideoChips } from "./ComposerVideos";
import { Fold } from "./WorkingLine";
import { ProjectIcon, type CardEnv } from "./TaskCards";

const WHITE = /^(#fff|#ffffff|white)$/i;
const CHAT_TEXT = "text-[length:var(--chat-size)] leading-[1.6] whitespace-pre-wrap break-words";
const ENTER = "fade-up var(--duration-base) var(--ease-enter)";

/** The photos the owner sent, as Chats show them: thumbnails that open full size. The count stands in until they load or once they're gone. */
/** A sent message's photos and videos, above its text. */
function SentMedia({ message }: { message: OrchestratorMessage }) {
  return (
    <>
      <SentPhotos message={message} />
      {message.videos?.length ? (
        <div className="flex justify-end">
          <VideoChips videos={message.videos.map((video) => ({ ...video, id: video.path }))} />
        </div>
      ) : null}
    </>
  );
}

function SentPhotos({ message }: { message: OrchestratorMessage }) {
  const [images, setImages] = useState<ImageAttachment[] | null>(null);
  const sent = message.images > 0 && !message.id.startsWith("sending-");
  useEffect(() => {
    if (!sent) return;
    let live = true;
    void readMessageImages(message.id).then((found) => live && setImages(found));
    return () => {
      live = false;
    };
  }, [message.id, sent]);
  if (images?.length)
    return (
      <div className="flex justify-end">
        <Attachments images={images} />
      </div>
    );
  if (message.images === 0 || (images === null && sent)) return null;
  return (
    <span className="flex items-center justify-end gap-1 text-12 text-ink-3">
      <Icon icon={Image01Icon} size={12} />
      {message.images === 1 ? "1 image" : `${message.images} images`}
    </span>
  );
}

function userBubbleColor(color: string) {
  return WHITE.test(color.trim()) ? "var(--field)" : `color-mix(in srgb, ${color} 42%, var(--page))`;
}

function State({ tone = "text-ink-3", children }: { tone?: string; children: ReactNode }) {
  return <span className={`flex shrink-0 items-center gap-1.5 text-12 ${tone}`}>{children}</span>;
}

function TaskState({ card, now }: { card: TaskCard; now: number }) {
  const { task } = card;
  if (card.offline) return <State>Disconnected</State>;
  if (task.state === "waiting") return <State>{startLabel(task, now)}</State>;
  if (card.kind === "deciding")
    return (
      <State>
        <SpinnerRing size={12} />
        Starting
      </State>
    );
  if (failedCard(card))
    return (
      <State tone="text-red-ink">
        <Icon icon={Alert02Icon} size={12} />
        Failed
      </State>
    );
  if (card.column === "needs")
    return (
      <State tone="text-orange-ink">
        <span aria-hidden className="size-2 rounded-full bg-orange" />
        Needs you
      </State>
    );
  if (card.column === "running")
    return (
      <State>
        <SpinnerRing size={12} />
        Building
      </State>
    );
  if (card.pullRequest === "merged")
    return (
      <State tone="text-purple-ink">
        <Icon icon={GitMergeIcon} size={12} />
        Merged
      </State>
    );
  if (card.column === "review" && card.pullRequestMark?.icon === "passed")
    return (
      <State tone="text-green-ink">
        <Icon icon={GitPullRequestIcon} size={12} />
        Checks passed
      </State>
    );
  if (card.column === "review")
    return (
      <State>
        <Icon icon={ViewIcon} size={12} />
        In review
      </State>
    );
  return (
    <State>
      <Icon icon={Tick02Icon} size={12} />
      Done
    </State>
  );
}

/** A task's live state under the message that started it; a task with a Chat opens it. */
function TaskRowBody({ card, env }: { card: TaskCard; env: CardEnv }) {
  const { task } = card;
  const meta =
    card.offline ??
    [env.projectName(task.projectPath), task.state === "started" ? env.computerName(task) : null, task.model && modelName(task.model)]
      .filter(Boolean)
      .join(" · ");
  return (
    <>
      <ProjectIcon path={task.projectPath} name={env.projectName(task.projectPath)} size={20} />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-13 font-medium text-ink">{task.title}</span>
        {meta && <span className="truncate text-12 text-ink-3">{meta}</span>}
      </span>
      <TaskState card={card} now={env.now} />
    </>
  );
}

const NO_CARDS: readonly TaskCard[] = [];
const ROW = "flex h-12 w-full items-center gap-2.5 px-4 text-left";

/** One task's row, which opens its Chat once it has one, with its PR's action beside it. */
function TaskRowLine({ card, env, onOpen }: { card: TaskCard; env: CardEnv; onOpen: (key: string) => void }) {
  const key = card.kind === "chat" ? card.key : null;
  const row = key ? (
    <button type="button" onClick={() => onOpen(key)} className={`${ROW} min-w-0 flex-1 transition-colors hover:bg-hover active:bg-hover-2`}>
      <TaskRowBody card={card} env={env} />
    </button>
  ) : (
    <div className={`${ROW} min-w-0 flex-1`}>
      <TaskRowBody card={card} env={env} />
    </div>
  );
  if (!card.mergeTarget) return row;
  return (
    <div className="flex items-center pr-3">
      {row}
      <PullRequestAction card={card} />
    </div>
  );
}

/** A task, or the tasks a reply is about, as rows in one card: title, Project, and where it stands (its PR included). */
function TaskRows({ cards, env, onOpen }: { cards: readonly TaskCard[]; env: CardEnv; onOpen: (key: string) => void }) {
  return (
    <div data-thread-tasks className={`flex w-full ${ANGELO_COLUMN} flex-col divide-y divide-line self-start overflow-hidden bg-surface`} style={BUBBLE}>
      {cards.map((card) => (
        <div key={card.task.id} data-thread-task={card.task.id}>
          <TaskRowLine card={card} env={env} onOpen={onOpen} />
        </div>
      ))}
    </div>
  );
}

function reasonOf(task: OrchestratorTask) {
  return (task.reason.computer ?? task.reason.role ?? task.reason.project)?.replace(/\.$/, "") ?? null;
}

/** Tasks started one after another, folded into one line: "Started 3 tasks", opened to list where each one runs. */
export function StartedGroup({ messages, cards, env }: { messages: readonly OrchestratorMessage[]; cards: ReadonlyMap<string, TaskCard>; env: CardEnv }) {
  return (
    <div data-thread-started className="mt-3 flex min-w-0 flex-col px-1">
      <Fold
        lead={
          <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-full bg-field text-ink-2">
            <Icon icon={PlayIcon} size={12} />
          </span>
        }
        label={`Started ${messages.length} tasks`}
      >
        {messages.map((message) => (
          <div key={message.id} className="flex h-6 items-center pl-1.5">
            <EventLine message={message} card={message.taskId ? cards.get(message.taskId) : undefined} env={env} inline />
          </div>
        ))}
      </Fold>
    </div>
  );
}

function EventLine({ message, card, env, inline = false }: { message: OrchestratorMessage; card: TaskCard | undefined; env: CardEnv; inline?: boolean }) {
  const task = card?.task;
  if (message.kind === "started" && task?.provider) {
    const reason = reasonOf(task);
    return (
      <p className={`flex max-w-full items-center gap-1.5 text-12 text-ink-3 ${inline ? "" : "self-center"}`}>
        {inline ? task.title : "Started"}
        <ProjectIcon path={task.projectPath} name={env.projectName(task.projectPath)} />
        <span className="truncate">
          {providerName(task.provider)} on {env.computerName(task)}
          {reason && ` · ${reason.charAt(0).toLowerCase()}${reason.slice(1)}`}
        </span>
      </p>
    );
  }
  if (message.kind === "failed")
    return (
      <p className="flex max-w-full items-center gap-1.5 self-center text-12 text-red-ink">
        <Icon icon={Alert02Icon} size={12} />
        <span className="min-w-0">{message.text}</span>
      </p>
    );
  return <p className="max-w-full self-center text-center text-12 text-ink-3">{message.text}</p>;
}

const RING = "ring-2 ring-accent";

function Quote({
  quote,
  quoted,
  color,
  onJump,
}: {
  quote: { id: string; text: string };
  quoted: OrchestratorMessage | undefined;
  color: string;
  onJump: (id: string) => void;
}) {
  return (
    <button
      type="button"
      data-thread-quote={quote.id}
      disabled={!quoted}
      onClick={() => onJump(quote.id)}
      className="mb-1.5 flex w-full items-stretch gap-2 text-left text-12 leading-5 text-ink-3 not-disabled:hover:text-ink-2"
    >
      <span aria-hidden className="w-0.5 shrink-0 rounded-full" style={{ background: quoted?.role === "bot" ? color : "var(--ink-3)" }} />
      <span className="min-w-0 flex-1 truncate">{quote.text}</span>
    </button>
  );
}

const NO_FILES = () => false;

/** The owner's reaction to a saved message; one still sending has none. */
function reactTo(message: OrchestratorMessage) {
  if (message.id.startsWith("sending-")) return undefined;
  return (emoji: string | null) =>
    void reactToMessage(message.id, emoji).catch((error: unknown) =>
      showToast({ text: `Couldn't react: ${error instanceof Error ? error.message : String(error)}`, tone: "error" }),
    );
}

/** What you sent, with its skill, Project, computer and photos as chips. */
function SentText({ text, images }: { text: string; images: number }) {
  const skill = leadingSkill(text);
  return <PromptText text={text} skills={new Map(skill ? [[skill.toLowerCase(), ""]] : [])} files={NO_FILES} images={images} />;
}

export function ThreadMessage({
  message,
  card,
  listed = NO_CARDS,
  env,
  color,
  spaced,
  fresh,
  onOpen,
  onReply,
  quoted,
  onJump,
  flashed,
  onChoose,
}: {
  message: OrchestratorMessage;
  card: TaskCard | undefined;
  /** The tasks a reply is about, listed under it. */
  listed?: readonly TaskCard[];
  env: CardEnv;
  color: string;
  spaced: boolean;
  fresh: boolean;
  onOpen: (key: string) => void;
  onReply: (message: OrchestratorMessage) => void;
  quoted: OrchestratorMessage | undefined;
  onJump: (id: string) => void;
  flashed: boolean;
  /** Sends one of the reply's choices as the answer to it; left out once the owner has answered. */
  onChoose?: (message: OrchestratorMessage, choice: string) => void;
}) {
  const ring = flashed ? RING : "";
  const quote = message.replyTo && <Quote quote={message.replyTo} quoted={quoted} color={color} onJump={onJump} />;
  const style = fresh ? { animation: ENTER } : undefined;
  const gap = spaced ? "mt-3" : "";
  const onReact = reactTo(message);
  if (message.role === "event")
    return (
      <div data-thread-message={message.id} className={`flex flex-col ${gap}`} style={style}>
        <EventLine message={message} card={card} env={env} />
      </div>
    );
  if (message.role === "user")
    return (
      <div data-thread-message={message.id} className={`flex flex-col gap-1.5 ${gap}`} style={style}>
        {message.routine && (
          <span data-thread-routine className="self-end text-12 text-ink-3">
            Routine · {message.routine.name}
          </span>
        )}
        {message.text || quote ? (
          <SentMedia message={message} />
        ) : (
          <Replyable end onReply={() => onReply(message)} reactions={message.reactions} onReact={onReact}>
            <div className="flex min-w-0 flex-col items-end gap-1.5">
              <SentMedia message={message} />
            </div>
          </Replyable>
        )}
        {(message.text || quote) && (
          <Replyable end onReply={() => onReply(message)} reactions={message.reactions} onReact={onReact}>
            <div
              className={`max-w-[70%] min-w-0 px-4 py-2.5 text-ink transition-shadow ${CHAT_TEXT} ${ring}`}
              style={{ ...BUBBLE, background: userBubbleColor(color) }}
            >
              {quote}
              <SentText text={message.text} images={message.images} />
            </div>
          </Replyable>
        )}
      </div>
    );
  return (
    <div data-thread-message={message.id} className={`flex flex-col gap-1.5 ${gap}`} style={style}>
      {message.kind === "idea" && message.idea ? (
        <IdeaMessage message={message} idea={message.idea} env={env} quote={quote} className={ring} onReply={() => onReply(message)} onReact={onReact} />
      ) : null}
      {message.text && message.kind !== "idea" && (
        <Replyable onReply={() => onReply(message)} reactions={message.reactions} onReact={onReact}>
          <div className={`${ANGELO_COLUMN} min-w-0 bg-surface px-4 py-2.5 text-ink transition-shadow ${CHAT_TEXT} ${ring}`} style={BUBBLE}>
            {quote}
            {message.text}
          </div>
        </Replyable>
      )}
      {message.kind === "brief" && message.brief && (
        <Replyable onReply={() => onReply(message)} {...(!message.text && { reactions: message.reactions, onReact })}>
          <BriefCard brief={message.brief} card={card} env={env} className={`transition-shadow ${ring}`} />
        </Replyable>
      )}
      {card && (message.kind !== "brief" || card.task.state === "started") && <TaskRows cards={[card]} env={env} onOpen={onOpen} />}
      {listed.length > 0 && <TaskRows cards={listed} env={env} onOpen={onOpen} />}
      {listed.length > 1 && <BulkActions cards={listed} />}
      {message.cards?.length ? <ReplyCards cards={message.cards} /> : null}
      {message.sources?.length ? <SourceChips sources={message.sources} /> : null}
      {onChoose && message.choices?.length ? (
        <div data-reply-choices className={`flex ${ANGELO_COLUMN} flex-wrap gap-1.5 self-start`}>
          {message.choices.map((choice) => (
            <Button
              key={choice}
              variant="secondary"
              size={28}
              shape="pill"
              className="h-auto! min-h-7 max-w-full py-1 whitespace-normal!"
              onClick={() => onChoose(message, choice)}
            >
              {choice}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
