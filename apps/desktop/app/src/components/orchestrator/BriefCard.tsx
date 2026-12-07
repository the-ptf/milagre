import { useState, type CSSProperties } from "react";
import { File01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { checksEditable, roleById, type OrchestratorBrief } from "@milagre/shared/orchestrator";
import { startingStatus, startLabel } from "@milagre/shared/orchestrator-thread";
import type { TaskCard } from "../../lib/orchestrator-board";
import { routeLabel } from "../../lib/orchestrator-names";
import { cancelTask, startTaskNow } from "../../lib/orchestrator-store";
import { Button } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { SectionLabel } from "../primitives/SectionLabel";
import { DoneWhen } from "./DoneWhen";
import { ProjectIcon, type CardEnv } from "./TaskCards";

/** The thread's bubbles keep the approved conversation's 22px corners, rounder than any card. */
export const BUBBLE: CSSProperties = { borderRadius: 22 };

function BriefActions({ card, now }: { card: TaskCard | undefined; now: number }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const task = card?.task;
  if (!task) return null;
  const run = (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    void action()
      .catch((cause: Error) => setError(cause.message))
      .finally(() => setBusy(false));
  };
  if (task.state === "waiting")
    return (
      <div className="mt-3 grid gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <Button size={28} disabled={busy} onClick={() => run(() => startTaskNow(task.id))}>
            Start now
          </Button>
          <Button variant="secondary" size={28} disabled={busy} onClick={() => run(() => cancelTask(task.id))}>
            Cancel
          </Button>
          <span className="text-12 text-ink-3 tabular-nums">{startLabel(task, now)}</span>
        </div>
        <InlineError size={12}>{error}</InlineError>
      </div>
    );
  if (task.state === "routing" && card.kind === "deciding") return <p className="mt-3 text-12 text-ink-3">{startingStatus(task) ?? "Starting…"}</p>;
  if (task.state === "started") return <p className="mt-3 text-12 text-ink-3">Started</p>;
  return null;
}

/** What the Orchestrator will send for a task: its title and route, the summary, what it assumed and the full prompt. */
export function BriefCard({ brief, card, env, className = "" }: { brief: OrchestratorBrief; card: TaskCard | undefined; env: CardEnv; className?: string }) {
  const [full, setFull] = useState(false);
  const task = card?.task;
  const title = brief.title ?? task?.title ?? "";
  const meta = task
    ? [env.projectName(task.projectPath), roleById(env.roles, task.role)?.name, task.model ? routeLabel(task) : null].filter(Boolean).join(" · ")
    : "";
  const asking = task?.state === "needs-answer" && task.question;
  return (
    <div data-thread-brief className={`w-[560px] max-w-[85%] bg-surface px-4 py-3 ${className}`} style={BUBBLE}>
      {title && (
        <div className="mb-2 flex items-center gap-2.5">
          <ProjectIcon path={task?.projectPath ?? null} name={task ? env.projectName(task.projectPath) : title} size={20} />
          <span className="grid min-w-0 flex-1">
            <span className="truncate text-13 font-medium text-ink">{title}</span>
            {meta && <span className="truncate text-12 text-ink-3">{meta}</span>}
          </span>
        </div>
      )}
      <p className="text-13 leading-5 text-ink">{brief.summary}</p>
      {(brief.assumptions.length > 0 || asking) && (
        <>
          <SectionLabel as="p" className="mt-3 mb-1">
            I assumed
          </SectionLabel>
          <ul className="grid gap-1">
            {brief.assumptions.map((assumption) => (
              <li key={assumption} className="flex items-start gap-2 text-13 leading-5 text-ink-2">
                <Icon icon={Tick02Icon} size={14} className="mt-0.5 shrink-0 text-green-ink" />
                <span className="min-w-0">{assumption}</span>
              </li>
            ))}
            {asking && (
              <li className="flex items-start gap-2 text-13 leading-5 text-ink-2">
                <span className="flex h-5 w-3.5 shrink-0 items-center justify-center">
                  <span aria-hidden className="size-2 rounded-full bg-orange" />
                </span>
                <span className="min-w-0">
                  {asking.text} <span className="font-semibold text-orange-ink">Asked below</span>
                </span>
              </li>
            )}
          </ul>
        </>
      )}
      <DoneWhen checks={brief.checks} taskId={task?.id ?? null} editable={checksEditable(task)} />
      <Button variant="quiet" size={24} aria-expanded={full} className="mt-2 -ml-2" onClick={() => setFull((open) => !open)}>
        <Icon icon={File01Icon} size={14} />
        {full ? "Hide the full prompt" : "See the full prompt"}
      </Button>
      {full && (
        <pre className="mt-1 max-h-72 overflow-auto rounded-control bg-inset p-3 font-mono text-12 leading-5 whitespace-pre-wrap text-ink-2">
          {brief.prompt}
        </pre>
      )}
      <BriefActions card={card} now={env.now} />
    </div>
  );
}
