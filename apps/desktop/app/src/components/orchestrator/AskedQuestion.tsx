import { useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import { ArrowUp02Icon } from "@hugeicons/core-free-icons";
import { answerTask } from "../../lib/orchestrator-store";
import { QuestionOptionRow } from "../agents/ComposerQuestion";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { ANGELO_COLUMN, BUBBLE } from "./BriefCard";

/** The last option: a gray "Other" the owner types their own answer into, text only. */
function OtherOption({
  index,
  busy,
  field,
  onSend,
}: {
  index: number;
  busy: boolean;
  field: RefObject<HTMLInputElement | null>;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const typed = text.trim();
  return (
    <form
      className="flex w-full items-center gap-2.5 rounded-control px-1.5 py-1 transition-colors focus-within:bg-hover hover:bg-hover"
      onSubmit={(event) => {
        event.preventDefault();
        if (typed && !busy) onSend(typed);
      }}
    >
      <span aria-hidden className="flex size-5 shrink-0 items-center justify-center rounded-chip bg-field text-11 font-semibold text-ink-2">
        {index < 9 ? index + 1 : ""}
      </span>
      <input
        ref={field}
        aria-label="Other answer"
        placeholder="Other"
        autoComplete="off"
        disabled={busy}
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="min-h-6 min-w-0 flex-1 bg-transparent text-13 font-medium text-ink outline-none placeholder:text-ink-3"
      />
      {typed && (
        <button
          type="submit"
          aria-label="Send answer"
          disabled={busy}
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-ink text-on-ink transition-[opacity,scale] duration-fast enabled:hover:opacity-90 enabled:active:scale-press disabled:opacity-40"
        >
          <Icon icon={ArrowUp02Icon} size={14} />
        </button>
      )}
    </form>
  );
}

/** The question Angelo asks before starting a task, answered right in the conversation: pick an option, or type one in Other. */
export function AskedQuestion({ task }: { task: OrchestratorTask }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const question = task.question;
  if (!question) return null;
  const send = (answer: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void answerTask(task.id, answer)
      .catch((failure: Error) => setError(failure.message || "Couldn't send your answer."))
      .finally(() => setBusy(false));
  };
  const pickWithKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target instanceof HTMLInputElement || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing) return;
    if (!/^[1-9]$/.test(event.key)) return;
    const index = Number(event.key) - 1;
    const option = question.options[index];
    if (!option && index !== question.options.length) return;
    event.preventDefault();
    if (option) send(option.label);
    else field.current?.focus();
  };
  return (
    <section
      data-thread-question={task.id}
      aria-label={`${task.title}: ${question.text}`}
      className={`grid w-full ${ANGELO_COLUMN} gap-2 bg-surface px-4 py-3`}
      style={BUBBLE}
    >
      <p className="flex min-w-0 items-center gap-2 text-12 text-ink-3">
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-orange" />
        <span className="truncate">Before I start: {task.title}</span>
      </p>
      <h3 className="text-15 font-semibold text-ink">{question.text}</h3>
      <div className="-mx-1.5 grid gap-0.5" onKeyDown={pickWithKey}>
        <div role="radiogroup" aria-label={question.text} className="grid gap-0.5">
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
        <OtherOption index={question.options.length} busy={busy} field={field} onSend={send} />
      </div>
      <InlineError size={12}>{error}</InlineError>
    </section>
  );
}
