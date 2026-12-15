import type { KeyboardEvent } from "react";
import { GitPullRequestIcon, Ticket01Icon, Tick02Icon, TimeScheduleIcon } from "@hugeicons/core-free-icons";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import { todayActionKey, type TodayDone, type TodayItem } from "@milagre/shared/orchestrator-today";
import type { TaskCard } from "../../lib/orchestrator-board";
import { selectAngeloView, showTaskQuestion } from "../../lib/orchestrator-store";
import { useOrchestratorToday } from "../../lib/use-orchestrator-today";
import { Icon } from "../primitives/Icon";
import { ScrollArea } from "../primitives/ScrollArea";
import { Select } from "../primitives/Select";
import { SpinnerRing } from "../primitives/SpinnerRing";
import { ProjectIcon, type CardEnv } from "./TaskCards";
import { TodayActionButton } from "./TodayAction";

const ALL = "all";
const ROW = "flex min-h-12 w-full items-center gap-3 rounded-control px-2 py-1.5 text-left transition-colors hover:bg-hover";

const longDate = (now: number) => {
  const parts = new Map(
    new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).formatToParts(now).map((part) => [part.type, part.value]),
  );
  return `${parts.get("weekday")}, ${parts.get("day")} ${parts.get("month")}`;
};

function Section({ title, count, dot, children }: { title: string; count: number; dot?: boolean; children: React.ReactNode }) {
  return (
    <section className="mb-5">
      <div className="flex h-7 items-center gap-1.5 px-2 text-12 font-medium text-ink-2">
        {dot && <span aria-hidden className="size-2 rounded-full bg-orange" />}
        {title}
        <span className="font-normal text-ink-3 tabular-nums">{count}</span>
      </div>
      <div className="rounded-card bg-surface p-1 shadow-card">
        {count === 0 ? <p className="px-2 pt-1 pb-2 text-12 text-ink-3">Nothing here</p> : children}
      </div>
    </section>
  );
}

function Lead({ item, env }: { item: Pick<TodayItem, "projectPath" | "source" | "idle">; env: CardEnv }) {
  if (item.projectPath) return <ProjectIcon path={item.projectPath} name={env.projectName(item.projectPath)} size={20} />;
  return (
    <span className="flex size-5 shrink-0 items-center justify-center text-ink-3">
      <Icon icon={item.source === "linear" ? Ticket01Icon : item.idle ? TimeScheduleIcon : GitPullRequestIcon} size={16} />
    </span>
  );
}

function pressed(event: KeyboardEvent, open: () => void) {
  if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault();
  open();
}

function ItemRow({
  item,
  env,
  primary,
  onOpen,
  onAnswer,
  onOpenTask,
}: {
  item: TodayItem;
  env: CardEnv;
  primary: boolean;
  onOpen: (item: Pick<TodayItem, "taskId" | "url">) => void;
  onAnswer: (taskId: string) => void;
  onOpenTask: (taskId: string) => void;
}) {
  const openable = Boolean(item.taskId || item.url);
  const open = () => openable && onOpen(item);
  return (
    <div
      role={openable ? "button" : undefined}
      tabIndex={openable ? 0 : undefined}
      data-today-row={item.key}
      onClick={open}
      onKeyDown={(event) => pressed(event, open)}
      className={`${ROW} ${openable ? "cursor-pointer" : ""}`}
    >
      <Lead item={item} env={env} />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className={`text-13 font-medium text-ink ${item.action?.kind === "allow" ? "break-words whitespace-pre-wrap" : "truncate"}`}>{item.title}</span>
        <span className="truncate text-12 text-ink-3">
          {item.meta}
          {item.tag && <span className="text-red-ink"> · {item.tag}</span>}
        </span>
      </div>
      {item.action ? (
        <TodayActionButton key={todayActionKey(item.action)} action={item.action} primary={primary} onAnswer={onAnswer} onOpenTask={onOpenTask} />
      ) : item.idle ? (
        <Icon icon={TimeScheduleIcon} size={14} className="shrink-0 text-ink-3" />
      ) : (
        <SpinnerRing size={14} />
      )}
    </div>
  );
}

function DoneRow({ item, onOpen }: { item: TodayDone; onOpen: (item: Pick<TodayItem, "taskId" | "url">) => void }) {
  const openable = Boolean(item.taskId || item.url);
  const open = () => openable && onOpen(item);
  return (
    <div
      role={openable ? "button" : undefined}
      tabIndex={openable ? 0 : undefined}
      data-today-row={item.key}
      onClick={open}
      onKeyDown={(event) => pressed(event, open)}
      className={`flex h-9 w-full items-center gap-3 rounded-control px-2 text-left text-13 text-ink-2 transition-colors hover:bg-hover ${openable ? "cursor-pointer" : ""}`}
    >
      <span className="flex size-5 shrink-0 items-center justify-center text-green-ink">
        <Icon icon={Tick02Icon} size={14} />
      </span>
      <span className="truncate">{item.title}</span>
    </div>
  );
}

export function OrchestratorToday({
  cards,
  tasks,
  env,
  project,
  boardShown,
  onProject,
  onOpen,
  onAnswer,
}: {
  cards: readonly TaskCard[];
  tasks: readonly OrchestratorTask[];
  env: CardEnv;
  project: string | null;
  boardShown: boolean;
  onProject: (path: string | null) => void;
  onOpen: (key: string) => void;
  onAnswer: (taskId: string) => void;
}) {
  const today = useOrchestratorToday({ cards, tasks, projects: env.projects, project, now: env.now });
  const paths = new Set([...today.needs, ...today.queue, ...today.working, ...today.done].flatMap((item) => (item.projectPath ? [item.projectPath] : [])));
  const projects = env.projects.filter((entry) => entry.path === project || paths.has(entry.path));
  const filter = project && projects.some((entry) => entry.path === project) ? project : ALL;
  const openTask = (taskId: string) => {
    const card = cards.find((entry) => entry.task.id === taskId);
    if (card?.kind === "answer") showTaskQuestion(taskId);
    else if (card?.key) onOpen(card.key);
    else selectAngeloView(boardShown ? "board" : "chat");
  };
  const answer = (taskId: string) => {
    if (cards.find((entry) => entry.task.id === taskId)?.kind === "answer") showTaskQuestion(taskId);
    else onAnswer(taskId);
  };
  const open = (item: Pick<TodayItem, "taskId" | "url">) => {
    if (item.taskId) openTask(item.taskId);
    else if (item.url) window.open(item.url, "_blank", "noopener,noreferrer");
  };
  const rows = (items: readonly TodayItem[], first = false) =>
    items.map((item, index) => (
      <ItemRow key={item.key} item={item} env={env} primary={first && index === 0} onOpen={open} onAnswer={answer} onOpenTask={openTask} />
    ));
  return (
    <section
      data-orchestrator-today
      aria-label="Today"
      className="flex min-h-0 flex-1 flex-col"
      style={{ animation: "fade-in var(--duration-base) var(--ease-enter)" }}
    >
      <div className="flex h-10 shrink-0 items-center gap-2 px-6">
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <h2 className="text-15 font-semibold text-ink">Today</h2>
          <span className="truncate text-12 text-ink-3">{longDate(env.now)}</span>
        </div>
        <Select
          label="Project"
          variant="chip"
          width={240}
          value={filter}
          options={[{ value: ALL, label: "All Projects" }, ...projects.map((entry) => ({ value: entry.path, label: entry.name }))]}
          onChange={(path) => onProject(path === ALL ? null : path)}
        />
      </div>
      <ScrollArea className="min-h-0 flex-1 px-6 pt-2 pb-4">
        <div className="grid gap-5" style={{ gridTemplateColumns: "minmax(0, 1.35fr) minmax(0, 1fr)" }}>
          <div className="min-w-0">
            <Section title="Needs you" count={today.needs.length} dot={today.needs.length > 0}>
              {rows(today.needs, true)}
            </Section>
            <Section title="Your queue" count={today.queue.length}>
              {rows(today.queue)}
            </Section>
          </div>
          <div className="min-w-0">
            <Section title="Angelo is on it" count={today.working.length}>
              {rows(today.working)}
            </Section>
            <Section title="Done today" count={today.done.length}>
              {today.done.map((item) => (
                <DoneRow key={item.key} item={item} onOpen={open} />
              ))}
            </Section>
          </div>
        </div>
      </ScrollArea>
    </section>
  );
}
