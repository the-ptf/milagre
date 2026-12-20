import { useState, type KeyboardEvent } from "react";
import { chatKey } from "@milagre/shared/agent-runs";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import type { PullRequestListItem, PullRequestRow } from "@milagre/shared/pull-request-list";
import { BrowserPanel } from "../agents/BrowserPanel";
import { PullRequestPane } from "../pull-requests/PullRequestPane";
import { openBrowserTab, setBrowserOpen } from "../../lib/browser-panel";
import { EmptyState } from "../primitives/EmptyState";
import { SweepText } from "../primitives/SweepText";
import {
  AlertCircleIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Flag01Icon,
  Layers01Icon,
  GitPullRequestIcon,
  Ticket01Icon,
  Tick02Icon,
  TimeScheduleIcon,
} from "@hugeicons/core-free-icons";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import {
  todayEmpty,
  todayIsClear,
  todaySky,
  type TodaySections,
  todayDestination,
  todayActionKey,
  type TodayDone,
  type TodayItem,
} from "@milagre/shared/orchestrator-today";
import type { TaskCard } from "../../lib/orchestrator-board";
import { Mascot } from "./Mascot";
import { useMascotLook, selectAngeloView, showTaskQuestion } from "../../lib/orchestrator-store";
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

const BROWSER = "angelo:today";

function prRow(pr: PullRequestListItem): PullRequestRow {
  const computerId = LOCAL_COMPUTER;
  return {
    ...pr,
    computerId,
    computerIds: [computerId],
    offline: false,
    projects: pr.projects.map((project) => ({ ...project, computerId })),
    chats: pr.chats.map((chat) => ({ ...chat, computerId })),
  };
}

const emptyIcons = { needs: CheckmarkCircle02Icon, queue: Layers01Icon, working: Clock01Icon, done: Flag01Icon, unavailable: AlertCircleIcon };

function ClearDay() {
  const { color } = useMascotLook();
  return (
    <div className="flex flex-col items-center pt-[clamp(40px,15vh,160px)]">
      <div aria-hidden className="relative flex h-24 w-[216px] max-w-full items-center justify-center">
        <svg viewBox="0 0 216 96" className="absolute inset-0 size-full text-accent" fill="none" stroke="currentColor" strokeLinecap="round">
          <path d={todaySky.clouds} strokeWidth={1.5} opacity={0.4} />
          <path d={todaySky.stars} fill="currentColor" opacity={0.75} />
          <path d={todaySky.dots} strokeWidth={3} opacity={0.5} />
          <ellipse cx={108} cy={90} rx={23} ry={3} fill="currentColor" stroke="none" opacity={0.12} />
        </svg>
        <Mascot color={color} size={72} mood="happy" still />
      </div>
      <EmptyState className="px-3 pt-4" title={<span className="text-15 font-semibold">{todayEmpty.title}</span>}>
        {todayEmpty.detail}
      </EmptyState>
    </div>
  );
}

function Section({
  title,
  count,
  dot,
  loading,
  unavailable,
  empty,
  children,
}: {
  title: string;
  count: number;
  dot?: boolean;
  loading: boolean;
  unavailable: boolean;
  empty: keyof TodaySections;
  children: React.ReactNode;
}) {
  const message = unavailable ? "unavailable" : empty;
  return (
    <section className="mb-5 min-w-0" aria-label={title} aria-busy={loading}>
      <div className="flex h-7 items-center gap-1.5 px-2 text-12 font-medium text-ink-2">
        {dot && <span aria-hidden className="size-2 rounded-full bg-orange" />}
        {title}
        {!unavailable && count > 0 && <span className="font-normal text-ink-3 tabular-nums">{count}</span>}
        {unavailable && !loading && count > 0 && <span className="text-ink-3">Some items unavailable</span>}
        {loading && (
          <SweepText role="status" running className="overflow-hidden text-ink-3">
            {count ? "Refreshing…" : "Loading…"}
          </SweepText>
        )}
      </div>
      {count ? (
        <ScrollArea chainScroll data-today-list={title} className="max-h-[min(360px,42vh)] rounded-card bg-surface p-1 shadow-card">
          {children}
        </ScrollArea>
      ) : loading ? (
        <div aria-hidden className="rounded-card bg-surface p-1 shadow-card">
          {["w-3/5", "w-4/5", "w-1/2"].map((width) => (
            <div key={width} className="flex h-12 items-center gap-3 px-2">
              <span className="size-5 rounded-control bg-hover-2" />
              <span className={`flex flex-col gap-1.5 ${width}`}>
                {["w-full", "w-1/2"].map((size) => (
                  <span key={size} className={`relative h-2 overflow-hidden rounded-full bg-hover-2 ${size}`}>
                    <span className="sweep-band absolute inset-y-0 bg-ink/10 motion-reduce:hidden" />
                  </span>
                ))}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex min-h-12 items-center gap-3 px-3 text-13 text-ink-3">
          <span className="flex size-5 shrink-0 items-center justify-center">
            <Icon icon={emptyIcons[message]} size={16} className={message === "needs" ? "text-green" : undefined} />
          </span>
          {todayEmpty[message]}
        </div>
      )}
    </section>
  );
}

function Lead({ item, env }: { item: Pick<TodayItem, "projectPath" | "source" | "idle" | "projectName">; env: CardEnv }) {
  if (item.projectPath) return <ProjectIcon path={item.projectPath} name={item.projectName || env.projectName(item.projectPath)} size={20} />;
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
  onOpen: (item: TodayItem | TodayDone) => void;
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
          <span className="text-ink-2">{item.projectName || env.projectName(item.projectPath) || (item.idle ? "Angelo" : "No Project")}</span> · {item.meta}
          {item.tag && <span className="text-red-ink"> · {item.tag}</span>}
        </span>
      </div>
      {item.action ? (
        <TodayActionButton key={todayActionKey(item.action)} action={item.action} onOpen={open} primary={primary} onAnswer={onAnswer} onOpenTask={onOpenTask} />
      ) : item.idle ? (
        <Icon icon={TimeScheduleIcon} size={14} className="shrink-0 text-ink-3" />
      ) : (
        <SpinnerRing size={14} />
      )}
    </div>
  );
}

function DoneRow({ item, env, onOpen }: { item: TodayDone; env: CardEnv; onOpen: (item: TodayItem | TodayDone) => void }) {
  const openable = Boolean(item.taskId || item.url);
  return (
    <button type="button" disabled={!openable} data-today-row={item.key} onClick={() => onOpen(item)} className={ROW}>
      <Lead item={item} env={env} />
      <span className="min-w-0 flex-1 text-13 text-ink-2">
        <span className="block truncate">{item.title}</span>
        <span className="block truncate text-12 text-ink-3">{item.projectName || env.projectName(item.projectPath) || "No Project"}</span>
      </span>
      <Icon icon={Tick02Icon} size={14} className="shrink-0 text-green-ink" />
    </button>
  );
}

export function OrchestratorToday({
  cards,
  tasks,
  env,
  project,
  boardShown,
  openOnGithub,
  onProject,
  onOpen,
  onAnswer,
}: {
  cards: readonly TaskCard[];
  tasks: readonly OrchestratorTask[];
  env: CardEnv;
  project: string | null;
  boardShown: boolean;
  openOnGithub: boolean;
  onProject: (path: string | null) => void;
  onOpen: (key: string) => void;
  onAnswer: (taskId: string) => void;
}) {
  const [selected, setSelected] = useState<PullRequestRow | "browser" | null>(null);
  const { today, activity, loading, unavailable } = useOrchestratorToday({ cards, tasks, projects: env.projects, project, now: env.now });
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
  const open = (item: TodayItem | TodayDone) => {
    const target = todayDestination(item, openOnGithub);
    if (!target) return;
    if (target.kind === "external") return void window.open(target.url, "_blank", "noopener,noreferrer");
    if (target.kind === "browser") {
      openBrowserTab(BROWSER, target.url);
      setSelected("browser");
      return;
    }
    if (selected === "browser") setBrowserOpen(BROWSER, false);
    if (target.kind === "task") {
      setSelected(null);
      openTask(target.id);
    } else setSelected(prRow(target.pr));
  };
  const rows = (items: readonly TodayItem[], first = false) =>
    items.map((item, index) => (
      <ItemRow key={item.key} item={item} env={env} primary={first && index === 0} onOpen={open} onAnswer={answer} onOpenTask={openTask} />
    ));
  return (
    <div className="flex min-h-0 flex-1 gap-3">
      <section
        data-orchestrator-today
        aria-label="Today"
        className="@container flex min-h-0 min-w-0 flex-1 flex-col"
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
          <div data-today-activity className="mb-4 flex flex-col gap-3 px-2 @min-[520px]:flex-row @min-[520px]:gap-9">
            {activity.map(({ label, count, percent }, index) => {
              const pending = (index === 0 ? loading.done : loading.queue) && !count;
              return (
                <div key={label} className="min-w-0 flex-1">
                  <div className="mb-1.5 flex items-baseline justify-between gap-2 text-12 text-ink-2">
                    {label}
                    <span className="text-13 font-semibold text-ink tabular-nums">{pending ? "…" : (count?.toLocaleString() ?? "Unavailable")}</span>
                  </div>
                  <div aria-hidden className="h-1 overflow-hidden rounded-full bg-hover-2">
                    <div
                      className={`h-full rounded-full ${index === 0 ? "bg-green" : "bg-accent"}`}
                      style={{ width: `${percent}%`, minWidth: count ? 2 : 0 }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          {todayIsClear(today, loading, unavailable) ? (
            <ClearDay />
          ) : (
            <div className="grid grid-cols-1 gap-x-5 @min-[720px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
              <div className="min-w-0">
                <Section
                  title="Needs you"
                  empty="needs"
                  loading={loading.needs}
                  unavailable={unavailable.needs}
                  count={today.needs.length}
                  dot={today.needs.length > 0}
                >
                  {rows(today.needs, true)}
                </Section>
                <Section title="Your queue" empty="queue" loading={loading.queue} unavailable={unavailable.queue} count={today.queue.length}>
                  {rows(today.queue)}
                </Section>
              </div>
              <div className="min-w-0">
                <Section title="Angelo is on it" empty="working" loading={loading.working} unavailable={unavailable.working} count={today.working.length}>
                  {rows(today.working)}
                </Section>
                <Section title="Done today" empty="done" loading={loading.done} unavailable={unavailable.done} count={today.done.length}>
                  {today.done.map((item) => (
                    <DoneRow env={env} key={item.key} item={item} onOpen={open} />
                  ))}
                </Section>
              </div>
            </div>
          )}
        </ScrollArea>
      </section>
      {selected === "browser" ? (
        <BrowserPanel standalone chatKey={BROWSER} ports={[]} />
      ) : (
        selected && (
          <PullRequestPane
            key={selected.url}
            row={selected}
            rows={[selected]}
            review={null}
            onClose={() => setSelected(null)}
            onOpenChat={(chat) => {
              setSelected(null);
              onOpen(chatKey(chat.projectPath, chat.chatId, chat.computerId));
            }}
          />
        )
      )}
    </div>
  );
}
