import { ComputerIcon } from "@hugeicons/core-free-icons";
import { taskDoneAt } from "@milagre/shared/orchestrator";
import { orchestratorStats } from "@milagre/shared/orchestrator-thread";
import type { TaskCard } from "../../lib/orchestrator-board";
import { usePanelWidth } from "../agents/panel-width";
import { Icon } from "../primitives/Icon";
import { ResizeHandle } from "../primitives/ResizeHandle";
import { ScrollArea } from "../primitives/ScrollArea";
import { SectionLabel } from "../primitives/SectionLabel";
import { TaskListSections } from "./OrchestratorTaskList";
import type { CardEnv } from "./TaskCards";

const SPARK_PX = 16;

function Sparkline({ series }: { series: readonly number[] }) {
  const top = Math.max(1, ...series);
  return (
    <span aria-hidden className="mt-1.5 flex items-end gap-0.5" style={{ height: SPARK_PX }}>
      {[...series.entries()].map(([day, count]) => (
        <span
          key={day}
          className={`block w-[5px] rounded-t-inline ${day === series.length - 1 ? "bg-accent" : "bg-line-strong"}`}
          style={{ height: Math.max(2, Math.round((count / top) * SPARK_PX)) }}
        />
      ))}
    </span>
  );
}

function Tile({ value, label, series }: { value: number; label: string; series?: readonly number[] }) {
  return (
    <div className="flex flex-col items-center px-1 py-2.5 [&+&]:border-l [&+&]:border-line">
      <span className="text-15 font-medium text-ink tabular-nums">{value}</span>
      <span className="text-12 text-ink-3">{label}</span>
      {series ? <Sparkline series={series} /> : <span aria-hidden className="mt-1.5" style={{ height: SPARK_PX }} />}
    </div>
  );
}

function Heading({ title, note }: { title: string; note: string }) {
  return (
    <div className="mt-3 mb-1.5 flex items-baseline justify-between px-0.5 text-12">
      <SectionLabel as="h3">{title}</SectionLabel>
      <span className="text-ink-3">{note}</span>
    </div>
  );
}

/** Beside the conversation: today's numbers with a week of bars, where the work ran, and every task by column. */
export function OrchestratorSidePanel({
  cards,
  env,
  onOpen,
  onPick,
}: {
  cards: readonly TaskCard[];
  env: CardEnv;
  onOpen: (key: string) => void;
  onPick: (card: TaskCard) => void;
}) {
  const panel = usePanelWidth("orchestratorSide");
  const stats = orchestratorStats(
    cards.map((card) => ({
      createdAt: card.task.createdAt,
      doneAt: taskDoneAt(card.session, Boolean(card.run)),
      column: card.column,
      computer: card.task.computer,
    })),
    env.now,
  );
  return (
    <aside
      data-orchestrator-side-panel
      aria-label="Today and tasks"
      className="relative -mt-[var(--window-chrome-height)] flex min-h-0 shrink-0 flex-col border-l border-line pt-[var(--window-chrome-height)]"
      style={{ width: panel.width }}
    >
      <div aria-hidden className="title-drag absolute inset-x-0 top-0 h-[var(--window-chrome-height)]" />
      <ResizeHandle
        label="Resize the side panel"
        side="left"
        width={panel.width}
        min={panel.min}
        max={480}
        reset={panel.reset}
        onResize={panel.onResize}
        onCommit={panel.onCommit}
      />
      <ScrollArea className="min-h-0 flex-1 px-3 pb-6">
        <div className="px-1">
          <Heading title="Today" note="Bars: last 7 days" />
          <div className="grid grid-cols-3 overflow-hidden rounded-window border border-line-strong">
            <Tile value={stats.started.today} label="Started" series={stats.started.series} />
            <Tile value={stats.done.today} label="Done" series={stats.done.series} />
            <Tile value={stats.review} label="PRs in review" />
          </div>
          {stats.computers.length > 0 && (
            <>
              <Heading title="By computer" note="Last 7 days" />
              <ul className="grid gap-2.5">
                {stats.computers.map((computer) => (
                  <li key={computer.name ?? ""} className="grid gap-1.5">
                    <span className="flex items-center justify-between gap-2 text-12">
                      <span className="flex min-w-0 items-center gap-1.5 text-ink">
                        <Icon icon={ComputerIcon} size={14} className="shrink-0 text-ink-3" />
                        <span className="truncate">{computer.name ?? env.here}</span>
                      </span>
                      <span className="shrink-0 text-ink-3 tabular-nums">
                        {computer.count} · {computer.share}%
                      </span>
                    </span>
                    <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-field">
                      <span className="block h-full rounded-full bg-accent" style={{ width: `${computer.share}%` }} />
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
        <TaskListSections cards={cards} env={env} openKey={null} onOpen={onOpen} onBoard={onPick} />
      </ScrollArea>
    </aside>
  );
}
