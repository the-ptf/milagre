import { useState } from "react";
import { ArrowUp02Icon } from "@hugeicons/core-free-icons";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import { answerTask } from "../../lib/orchestrator-store";
import { QuestionOptionRow } from "../agents/ComposerQuestion";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { BUBBLE } from "./BriefCard";

/** The question Angelo asks before starting a task, answered right in the conversation: pick an option or type one. */
export function AskedQuestion({ task }: { task: OrchestratorTask }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const question = task.question;
  if (!question) return null;
  const send = (answer: string) => {
    const text = answer.trim();
    if (busy || !text) return;
    setBusy(true);
    setError(null);
    void answerTask(task.id, text)
      .catch((failure: Error) => setError(failure.message || "Couldn't send your answer."))
      .finally(() => setBusy(false));
  };
  return (
    <section
      data-thread-question={task.id}
      aria-label={`${task.title}: ${question.text}`}
      className="grid w-[560px] max-w-[85%] gap-2 bg-surface px-4 py-3"
      style={BUBBLE}
    >
      <p className="flex min-w-0 items-center gap-2 text-12 text-ink-3">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-orange" />
        <span className="truncate">Before I start: {task.title}</span>
      </p>
      <h3 className="text-15 font-semibold text-ink">{question.text}</h3>
      {question.options.length > 0 && (
        <div role="radiogroup" aria-label={question.text} className="-mx-1.5 grid gap-0.5">
          {question.options.map((option, index) => (
            <QuestionOptionRow
              key={option.label}
              index={index}
              label={option.label}
              description={option.description}
              picked={false}
              disabled={busy}
              onPick={() => send(option.label)}
            />
          ))}
        </div>
      )}
      <form
        className="flex min-h-9 items-center gap-1 rounded-control bg-field pr-1 pl-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          send(typed);
        }}
      >
        <input
          aria-label="Your answer"
          placeholder={question.options.length ? "Or type your own answer…" : "Type your answer…"}
          autoComplete="off"
          disabled={busy}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          className="min-w-0 flex-1 bg-transparent py-2 text-13 text-ink outline-none placeholder:text-ink-3"
        />
        <button
          type="submit"
          aria-label="Send answer"
          disabled={busy || !typed.trim()}
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-ink text-on-ink transition-[opacity,scale] duration-fast enabled:hover:opacity-90 enabled:active:scale-press disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Icon icon={ArrowUp02Icon} size={16} />
        </button>
      </form>
      <InlineError size={12}>{error}</InlineError>
    </section>
  );
}
