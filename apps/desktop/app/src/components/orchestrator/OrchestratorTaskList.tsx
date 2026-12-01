import { useState } from "react";
import { ArrowDown01Icon, ComputerIcon } from "@hugeicons/core-free-icons";
import { DONE_PREVIEW } from "@milagre/shared/orchestrator-thread";
import { listed, type TaskCard } from "../../lib/orchestrator-board";
import { useOrchestratorSections } from "../../lib/orchestrator-sections";
import { Icon } from "../primitives/Icon";
import { COLUMNS } from "./OrchestratorBoard";
import { CardTime, ProjectIcon, StatusMark, type CardEnv } from "./TaskCards";

function TaskRow({ card, env, open, onPick }: { card: TaskCard; env: CardEnv; open: boolean; onPick: () => void }) {
  const { task } = card;
  return (
    <button
      type="button"
      aria-current={open ? "true" : undefined}
      onClick={onPick}
      className={`flex h-12 w-full items-center gap-2 rounded-control px-2 text-left transition-colors active:bg-hover-2 ${open ? "bg-hover-2" : "hover:bg-hover"}`}
    >
      <span className="flex w-3.5 shrink-0 justify-center">
        <StatusMark card={card} />
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-13 font-medium text-ink">{task.title}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-11 text-ink-3">
          {task.projectPath && <ProjectIcon path={task.projectPath} name={env.projectName(task.projectPath)} />}
          <span className={`truncate ${card.column === "needs" ? "text-orange-ink" : ""}`}>
            {card.column === "needs" ? card.detail : env.projectName(task.projectPath) || card.detail}
          </span>
          {task.computer && (
            <span data-task-computer className="flex h-4 shrink-0 items-center gap-1 rounded-inline bg-field px-1.5 text-ink-2">
              <Icon icon={ComputerIcon} size={12} />
              {task.computer}
            </span>
          )}
        </span>
      </span>
      <span className="shrink-0 self-start pt-1.5 text-11 text-ink-3">
        <CardTime card={card} now={env.now} />
      </span>
    </button>
  );
}

/** The tasks grouped by board column in sections that fold, one row each; a task with a Chat opens it, any other calls `onBoard`. */
export function TaskListSections({
  cards,
  env,
  openKey,
  onOpen,
  onBoard,
}: {
  cards: readonly TaskCard[];
  env: CardEnv;
  openKey: string | null;
  onOpen: (key: string) => void;
  onBoard: (card: TaskCard) => void;
}) {
  const sections = useOrchestratorSections();
  const [allDone, setAllDone] = useState(false);
  return COLUMNS.map(({ id, name }) => {
    const list = cards.filter((card) => listed(card) && card.column === id);
    if (!list.length) return null;
    const open = sections.open(id);
    const shown = id === "done" && !allDone ? list.slice(0, DONE_PREVIEW) : list;
    const bodyId = `orchestrator-section-${id}`;
    return (
      <section key={id} aria-label={name} data-task-section={id} className="mt-0.5">
        <h3>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => sections.toggle(id)}
            className="flex h-7.5 w-full items-center gap-1.5 rounded-control px-2 text-left text-12 font-medium text-ink-3 transition-colors hover:bg-hover hover:text-ink-2 focus-visible:outline-2"
          >
            <Icon icon={ArrowDown01Icon} size={12} className={`shrink-0 text-ink-4 transition-transform duration-200 ${open ? "" : "-rotate-90"}`} />
            {name}
            <span className="font-normal tabular-nums">{list.length}</span>
          </button>
        </h3>
        <div
          id={bodyId}
          inert={!open}
          className={`grid transition-[grid-template-rows] duration-200 ease-out ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
        >
          <div className="min-h-0 overflow-hidden">
            {shown.map((card) => (
              <TaskRow
                key={card.task.id}
                card={card}
                env={env}
                open={card.key !== null && card.key === openKey}
                onPick={() => (card.key && card.kind === "chat" ? onOpen(card.key) : onBoard(card))}
              />
            ))}
            {shown.length < list.length && (
              <button
                type="button"
                onClick={() => setAllDone(true)}
                className="mt-0.5 flex h-7.5 w-full items-center justify-center rounded-control text-12 text-ink-3 transition-colors hover:bg-hover hover:text-ink-2"
              >
                Show all {list.length}
              </button>
            )}
          </div>
        </div>
      </section>
    );
  });
}
