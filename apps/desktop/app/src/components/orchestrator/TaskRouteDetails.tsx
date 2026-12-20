import { useEffect, useRef, useState, type ReactNode } from "react";
import { ComputerIcon } from "@hugeicons/core-free-icons";
import { TASK_OUTCOMES, taskRoomFacts, type OrchestratorRole, type OrchestratorTask } from "@milagre/shared/orchestrator";
import { useComputers } from "../../lib/computers";
import { routeLabel } from "../../lib/orchestrator-names";
import { Icon } from "../primitives/Icon";
import { Popover } from "../primitives/Popover";
import { Mascot } from "./Mascot";
import { ModelLabel } from "./TaskCards";

const OPEN_DELAY_MS = 120;
const CLOSE_DELAY_MS = 150;
const CARD_WIDTH = 296;

type Line = { label: string; value: string | null | undefined };
type Part = "role" | "model" | "computer";

function CardLines({ lines }: { lines: Line[] }) {
  const shown = lines.filter((line): line is { label: string; value: string } => Boolean(line.value));
  if (!shown.length) return null;
  return (
    <dl className="grid gap-2">
      {shown.map((line) => (
        <div key={line.label} data-task-route-line={line.label} className="grid gap-0.5">
          <dt className="text-11 text-ink-3">{line.label}</dt>
          <dd className="text-12 leading-snug text-ink-2">{line.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A routing chip; hovering or focusing it opens a card with what Angelo knew when it routed the task. */
function RouteHover({ part, label, chip, title, children }: { part: Part; label: string; chip: ReactNode; title: ReactNode; children: ReactNode }) {
  const button = useRef<HTMLButtonElement>(null);
  const timer = useRef<number | null>(null);
  const [open, setOpen] = useState(false);
  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const later = (next: () => void, delay: number) => {
    clear();
    timer.current = window.setTimeout(next, delay);
  };
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );
  return (
    <>
      <button
        ref={button}
        type="button"
        data-task-route-part={part}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={label}
        onClick={() => {
          clear();
          setOpen((value) => !value);
        }}
        onPointerEnter={() => later(() => setOpen(true), OPEN_DELAY_MS)}
        onPointerLeave={() => later(() => setOpen(false), CLOSE_DELAY_MS)}
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) setOpen(true);
        }}
        className="flex h-6 min-w-0 shrink items-center gap-1.5 rounded-chip px-1.5 text-12 whitespace-nowrap text-ink-2 transition-colors hover:bg-hover hover:text-ink aria-expanded:bg-hover aria-expanded:text-ink"
      >
        {chip}
      </button>
      {open && (
        <Popover
          anchor={button}
          align="start"
          width={CARD_WIDTH}
          role="dialog"
          label={label}
          onClose={() => setOpen(false)}
          onPointerEnter={clear}
          onPointerLeave={() => later(() => setOpen(false), CLOSE_DELAY_MS)}
          data-task-route-card={part}
        >
          <div className="flex flex-col gap-2.5 px-1.5 py-1">
            <div className="flex min-w-0 items-center gap-1.5 text-13 font-medium text-ink">{title}</div>
            {children}
          </div>
        </Popover>
      )}
    </>
  );
}

function RoomFacts({ facts }: { facts: string[] }) {
  if (!facts.length) return null;
  return (
    <div data-task-route-room className="grid gap-1">
      <span className="text-11 text-ink-3">At routing</span>
      <div className="flex flex-wrap gap-1">
        {facts.map((fact) => (
          <span key={fact} className="rounded-chip bg-hover px-1.5 py-0.5 text-12 tabular-nums text-ink-2">
            {fact}
          </span>
        ))}
      </div>
    </div>
  );
}

function Checks({ checks }: { checks: OrchestratorTask["checks"] }) {
  if (!checks.length) return null;
  return (
    <div data-task-route-checks className="grid gap-1">
      <span className="text-11 text-ink-3">{checks.length === 1 ? "1 check before it's done" : `${checks.length} checks before it's done`}</span>
      <ul className="grid gap-1">
        {checks.map((check) => (
          <li key={`${check.kind}:${check.text}`} className="flex min-w-0 gap-1.5 text-12 leading-snug text-ink-2">
            <span className="shrink-0 text-ink-3">{check.kind === "rule" ? "Rule" : "Look"}</span>
            <span className="line-clamp-2 min-w-0">{check.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function TaskRouteDetails({
  offline,
  task,
  role,
  project,
  account,
  mascotColor,
}: {
  offline: boolean;
  task: OrchestratorTask;
  role: OrchestratorRole | null | undefined;
  project: string;
  account: string;
  mascotColor: string;
}) {
  const { thisMac } = useComputers();
  const roleName = role?.name ?? task.role;
  const computer = task.computer ?? thisMac ?? "This computer";
  const outcome = TASK_OUTCOMES.find((option) => option.value === task.outcome);
  const dot = <span className="shrink-0 text-12 text-ink-3">·</span>;
  return (
    <div data-task-route-details className="flex min-w-0 items-center gap-0.5 px-1" style={{ animation: "fade-in var(--duration-base) var(--ease-enter)" }}>
      {roleName && (
        <>
          <RouteHover
            part="role"
            label={`Role: ${roleName}. Show what it will do`}
            chip={
              <>
                <Mascot size={14} color={mascotColor} />
                <span className="truncate">{roleName}</span>
              </>
            }
            title={
              <>
                <Mascot size={16} color={mascotColor} />
                <span className="truncate">{roleName}</span>
              </>
            }
          >
            {role?.description && <p className="text-12 leading-snug text-ink-2">{role.description}</p>}
            <CardLines
              lines={[
                { label: "Why this role", value: task.reason.role },
                { label: project ? `Why ${project}` : "Why this Project", value: task.reason.project },
                { label: "Done when", value: outcome?.description },
              ]}
            />
            <Checks checks={task.checks} />
          </RouteHover>
          {dot}
        </>
      )}
      <RouteHover
        part="model"
        label={`Model: ${routeLabel(task)}, on ${account}. Show the account it uses`}
        chip={<ModelLabel route={task} />}
        title={<ModelLabel route={task} />}
      >
        <CardLines
          lines={[
            { label: "Account", value: account },
            { label: "At routing", value: task.reason.account },
          ]}
        />
      </RouteHover>
      {dot}
      <RouteHover
        part="computer"
        label={`Runs on ${computer}. Show why`}
        chip={
          <>
            <Icon icon={ComputerIcon} size={14} className="shrink-0" />
            <span className="max-w-36 truncate">{computer}</span>
          </>
        }
        title={
          <>
            <Icon icon={ComputerIcon} size={16} className="shrink-0 text-ink-2" />
            <span className="truncate">{computer}</span>
            {!task.computer && <span className="shrink-0 font-normal text-ink-3">this computer</span>}
          </>
        }
      >
        {!offline && <RoomFacts facts={taskRoomFacts(task.room)} />}
        <CardLines lines={[{ label: task.computer ? "Why there" : "Why here", value: task.reason.computer }]} />
      </RouteHover>
    </div>
  );
}
