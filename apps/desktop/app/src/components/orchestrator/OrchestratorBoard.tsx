import { useEffect, useState } from "react";
import type { BoardColumn } from "@milagre/shared/orchestrator";
import type { TaskCard } from "../../lib/orchestrator-board";
import { ScrollArea } from "../primitives/ScrollArea";
import { Select } from "../primitives/Select";
import { AnswerCard, COLUMNS, ChatCard, DecidingCard, FailedCard, PickProjectCard, TASK_DRAG_TYPE, type CardEnv } from "./TaskCards";

const ALL = "all";

function useSettling(cards: readonly TaskCard[]) {
  const [settling, setSettling] = useState<ReadonlySet<string>>(() => new Set());
  const routing = cards.filter((card) => card.kind === "deciding").map((card) => card.task.id);
  const fresh = routing.filter((id) => !settling.has(id)).join("\n");
  useEffect(() => {
    if (fresh) setSettling((previous) => new Set([...previous, ...fresh.split("\n")]));
  }, [fresh]);
  const settle = (id: string) =>
    setSettling((previous) => {
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
  const deciding = (card: TaskCard) => card.kind === "deciding" || (card.kind === "chat" && settling.has(card.task.id));
  return { deciding, settle, column: (card: TaskCard): BoardColumn => (deciding(card) ? "running" : card.column) };
}

export function OrchestratorBoard({
  cards,
  env,
  project,
  onProject,
  hiddenTask,
  onOpen,
}: {
  cards: readonly TaskCard[];
  env: CardEnv;
  project: string | null;
  onProject: (path: string | null) => void;
  hiddenTask: string | null;
  onOpen: (key: string) => void;
}) {
  const [over, setOver] = useState<BoardColumn | null>(null);
  const { deciding, settle, column } = useSettling(cards);
  const paths = new Set(cards.flatMap((card) => (card.task.projectPath ? [card.task.projectPath] : [])));
  const projects = env.projects.filter((entry) => entry.path === project || paths.has(entry.path));
  const filter = project && projects.some((entry) => entry.path === project) ? project : ALL;
  const shown = cards.filter((card) => filter === ALL || card.task.projectPath === filter);
  const render = (card: TaskCard) => {
    if (deciding(card)) return <DecidingCard key={card.task.id} card={card} env={env} hidden={card.task.id === hiddenTask} onSettled={settle} />;
    if (card.kind === "pick-project") return <PickProjectCard key={card.task.id} card={card} env={env} />;
    if (card.kind === "answer") return <AnswerCard key={card.task.id} card={card} />;
    if (card.kind === "failed") return <FailedCard key={card.task.id} card={card} />;
    return <ChatCard key={card.task.id} card={card} env={env} onOpen={onOpen} />;
  };
  return (
    <section
      data-orchestrator-board
      aria-label="Tasks"
      className="flex min-h-0 flex-1 flex-col"
      style={{ animation: "fade-in var(--duration-base) var(--ease-enter)" }}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 px-6">
        <h2 className="text-15 font-semibold text-ink">Tasks</h2>
        <span className="text-12 text-ink-3 tabular-nums">{shown.length}</span>
        <span className="flex-1" />
        <Select
          label="Project"
          variant="chip"
          width={240}
          value={filter}
          options={[{ value: ALL, label: "All Projects" }, ...projects.map((entry) => ({ value: entry.path, label: entry.name }))]}
          onChange={(path) => onProject(path === ALL ? null : path)}
        />
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-4 gap-3 px-6 pb-4">
        {COLUMNS.map(({ id, name }) => {
          const list = shown.filter((card) => column(card) === id);
          return (
            <div
              key={id}
              data-board-column={id}
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes(TASK_DRAG_TYPE)) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                setOver(id);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver((current) => (current === id ? null : current));
              }}
              onDrop={(event) => {
                setOver(null);
                const taskId = event.dataTransfer.getData(TASK_DRAG_TYPE);
                const card = cards.find((entry) => entry.task.id === taskId);
                if (!card || column(card) === id) return;
                event.preventDefault();
                env.onMove(taskId, id);
              }}
              className={`flex min-h-0 flex-col rounded-card bg-canvas p-2 shadow-hairline transition-shadow ${over === id ? "ring-2 ring-accent" : ""}`}
            >
              <div className="flex h-7 shrink-0 items-center gap-2 px-1 pb-1 text-12 font-medium text-ink-2">
                {id === "needs" && <span aria-hidden className="size-2 rounded-full bg-orange" />}
                {name}
                <span className="font-normal text-ink-3 tabular-nums">{list.length}</span>
              </div>
              <ScrollArea className="flex min-h-0 flex-1 flex-col gap-2">
                {list.map(render)}
                {list.length === 0 && <p className="px-2 py-4 text-center text-12 text-ink-3">Nothing here</p>}
              </ScrollArea>
            </div>
          );
        })}
      </div>
    </section>
  );
}
