import { useRef, useState } from "react";
import { Alert02Icon, BubbleChatQuestionIcon, Folder01Icon, PaintBoardIcon, ShieldAlertIcon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import { asksInComposer } from "@milagre/shared/question-composer";
import type { QuestionRequest } from "../../model";
import { bridgeForKey } from "../../lib/computer-bridge";
import type { TaskCard } from "../../lib/orchestrator-board";
import { answerTask, dismissTask, pickTaskProject, rerouteTask } from "../../lib/orchestrator-store";
import { answerSummary } from "../../lib/question-answers";
import { CompactQuestionComposer } from "../agents/ComposerQuestion";
import { PermissionCard } from "../agents/PermissionCard";
import { Button } from "../primitives/Button";
import { InlineError } from "../primitives/InlineError";

export type Projects = readonly { path: string; name: string }[];
type Act = (run: () => Promise<unknown>) => void;

const sentId = (card: TaskCard) => `${card.task.id}:${card.ask ? card.ask.request.requestId : card.kind}`;

export function kindIcon(card: TaskCard): IconSvgElement {
  if (card.kind === "pick-project") return Folder01Icon;
  if (card.ask?.kind === "approval") return ShieldAlertIcon;
  if (card.kind === "answer" || card.ask?.kind === "question") return BubbleChatQuestionIcon;
  if (card.designsToPick.length) return PaintBoardIcon;
  return Alert02Icon;
}

export const failedCard = (card: TaskCard) => card.kind === "failed" || card.state === "failed";

function oneQuestion(requestId: string, question: string, options: { label: string; description?: string }[], allowOther: boolean): QuestionRequest {
  return {
    requestId,
    questions: [{ id: "answer", header: "Answer", question, options, multiSelect: false, allowOther, secret: false }],
  };
}

/** The body of a waiting task: the Orchestrator's own question, its Project pick, a failed start, or its Chat's question or approval. */
export function CardBody({ card, projects, busy, act }: { card: TaskCard; projects: Projects; busy: boolean; act: Act }) {
  const { task, key, ask } = card;
  if (card.kind === "pick-project")
    return (
      <CompactQuestionComposer
        busy={busy}
        question={{
          request: oneQuestion(
            `project:${task.id}`,
            card.detail,
            projects.map((project) => ({ label: project.name })),
            false,
          ),
          waiting: 0,
          onAnswer: (answers) => {
            const project = projects.find((item) => item.name === answers?.answer?.[0]);
            act(() => (project ? pickTaskProject(task.id, project.path) : dismissTask(task.id)));
          },
        }}
      />
    );
  if (card.kind === "answer")
    return (
      <CompactQuestionComposer
        busy={busy}
        question={{
          request: oneQuestion(`answer:${task.id}`, card.detail, task.question?.options ?? [], true),
          waiting: 0,
          onAnswer: (answers) => {
            const answer = answers?.answer?.[0];
            act(() => (answer ? answerTask(task.id, answer) : Promise.resolve()));
          },
        }}
      />
    );
  if (card.kind === "failed")
    return (
      <>
        <InlineError size={12}>{card.detail}</InlineError>
        <div className="flex items-center gap-1.5">
          <Button variant="secondary" size={24} disabled={busy} onClick={() => act(() => rerouteTask(task.id, {}))}>
            Re-route
          </Button>
          <span className="flex-1" />
          <Button variant="quiet" size={24} disabled={busy} onClick={() => act(() => dismissTask(task.id))}>
            Dismiss
          </Button>
        </div>
      </>
    );
  if (key && ask?.kind === "question" && asksInComposer(ask.request))
    return (
      <CompactQuestionComposer
        key={ask.request.requestId}
        busy={busy}
        question={{
          request: ask.request,
          waiting: 0,
          onAnswer: (answers, images) =>
            act(() =>
              bridgeForKey(key).answerQuestion(
                key,
                ask.request.requestId,
                answers,
                answers ? answerSummary(ask.request.questions, answers, images) : undefined,
                answers ? images : undefined,
              ),
            ),
        }}
      />
    );
  if (key && ask?.kind === "approval")
    return (
      <PermissionCard
        variant="inline"
        request={ask.request}
        waiting={0}
        answering={busy ? "allow" : null}
        onAnswer={(decision) => act(() => bridgeForKey(key).respondToPermission(key, ask.request.requestId, decision))}
      />
    );
  if (card.designsToPick.length)
    return (
      <div data-orchestrator-design-pick className="grid gap-0.5">
        <h2 className="text-15 font-semibold text-ink">Pick a design</h2>
        <p className="text-13 text-ink-2">{card.designsToPick.length} options are waiting for your choice. The task goes on from the one you choose.</p>
      </div>
    );
  return <p className="text-13 text-ink-2">{card.detail}</p>;
}

/** Every task that needs the owner, one at a time: which one shows, paging, and sending an answer that moves to the next. */
export function useAnswerQueue(cards: readonly TaskCard[]) {
  const [sent, setSent] = useState<ReadonlySet<string>>(() => new Set());
  const [focus, setFocus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [step, setStep] = useState(0);
  const pending = useRef(false);
  const shown = cards.filter((card) => !sent.has(sentId(card)));
  const at = Math.max(
    0,
    shown.findIndex((entry) => entry.task.id === focus),
  );
  const card = shown[at];
  const move = (by: number) => {
    if (shown.length < 2) return;
    setFocus(shown[(at + by + shown.length) % shown.length]?.task.id ?? null);
    setStep(by);
    setError("");
  };
  const send = async (run: () => Promise<unknown>) => {
    if (pending.current || !card) return;
    const id = sentId(card);
    const rest = shown.filter((entry) => entry !== card);
    const next = rest[Math.min(at, rest.length - 1)]?.task.id ?? null;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      if ((await run()) === false) throw new Error("This is no longer waiting.");
      setSent((previous) => new Set(previous).add(id));
      setFocus(next);
      setStep(1);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn't send your answer.");
      throw failure;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const act: Act = (run) => void send(run).catch(() => {});
  return { shown, at, card, busy, error, step, key: card ? `${sentId(card)}:${at}` : "", move, act, send };
}
