import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown01Icon, GitMergeIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { cheerLabel } from "@milagre/shared/orchestrator-thread";
import { useMotionScale } from "../../lib/ease";
import { HOVER_FILL } from "../agents/StepRow";
import { Button } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { SweepText } from "../primitives/SweepText";
import { Mascot, type Look } from "./Mascot";

const LOOK_MS = 700;
const CHEER_MS = 2600;
const LOOKS: Look[] = [
  { x: -0.85, y: -0.15 },
  { x: 0.75, y: -0.35 },
  { x: 0.2, y: 0.55 },
  { x: -0.5, y: 0.35 },
  { x: 0.85, y: 0.1 },
  { x: 0, y: -0.7 },
];

/**
 * While the Orchestrator reads a message or places a task: Pebble looking around, what it is doing, and for how long.
 * `onStop` stops the work on the owner's message `messageId`, so a new question doesn't wait behind it.
 */
export function WorkingLine({
  since,
  color,
  status,
  messageId,
  onStop,
}: {
  since: number;
  color: string;
  status: string;
  messageId?: string;
  onStop?: (messageId: string) => void;
}) {
  const scale = useMotionScale();
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setTick((value) => value + 1);
      setNow(Date.now());
    }, LOOK_MS);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div role="status" data-orchestrator-working className="group/working mt-3 flex w-fit max-w-full items-center gap-2.5 px-1 pt-1 text-12 text-ink-3">
      <span className="sr-only">Working</span>
      <Mascot size={28} color={color} mood="thinking" look={scale ? (LOOKS[tick % LOOKS.length] ?? null) : null} />
      <span aria-hidden className="flex min-w-0 items-center gap-1.5">
        <SweepText key={status} running className="truncate" style={scale ? { animation: "fade-up var(--duration-base) var(--ease-enter)" } : undefined}>
          {status}
        </SweepText>
        <span className="shrink-0 tabular-nums">· {Math.max(0, Math.floor((now - since) / 1000))}s</span>
      </span>
      {messageId && onStop && (
        <Button
          variant="quiet"
          size={24}
          data-orchestrator-stop
          className="[@media(hover:hover)_and_(pointer:fine)_and_(not_(any-pointer:coarse))]:group-[:not(:hover,:focus-within)]/working:opacity-0"
          onClick={() => onStop(messageId)}
        >
          Stop
        </Button>
      )}
    </div>
  );
}

export type Cheer = { id: string; title: string; merged: boolean; key: string | null };

function CheerIcons({ cheers }: { cheers: readonly Cheer[] }) {
  const kinds = [...new Set(cheers.map((cheer) => cheer.merged))];
  return (
    <span aria-hidden className="isolate flex shrink-0 items-center pl-1.5">
      {kinds.map((merged) => (
        <span
          key={String(merged)}
          className={`-ml-1.5 flex size-5 items-center justify-center rounded-full bg-field ring-2 ring-page ${merged ? "text-purple-ink" : "text-ink-2"}`}
        >
          <Icon icon={merged ? GitMergeIcon : Tick02Icon} size={12} />
        </span>
      ))}
    </span>
  );
}

/** A run of thread events folded into one line like a turn's tool calls, opened with its chevron to list each one. */
export function Fold({ lead, label, children }: { lead: ReactNode; label: string; children: ReactNode }) {
  const scale = useMotionScale();
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  return (
    <>
      <button type="button" aria-expanded={open} className={FOLD_ROW} onClick={() => setOpen((value) => !value)}>
        {lead}
        <span role="status" className="min-w-0 truncate">
          {label}
        </span>
        <span
          aria-hidden
          className={`shrink-0 text-ink-3 transition-[color,rotate] duration-base ease-enter group-hover/fold:text-ink ${open ? "rotate-180" : ""}`}
        >
          <Icon icon={ArrowDown01Icon} size={12} />
        </span>
      </button>
      <div
        ref={list}
        inert={!open}
        onTransitionEnd={(event) => {
          if (open && event.target === event.currentTarget) list.current?.scrollIntoView({ block: "nearest", behavior: scale ? "smooth" : "auto" });
        }}
        className="grid scroll-mb-10 transition-[grid-template-rows,opacity] duration-slow ease-enter"
        style={{ gridTemplateRows: open ? "1fr" : "0fr", opacity: open ? 1 : 0 }}
      >
        <div className="flex min-w-0 flex-col overflow-hidden">{children}</div>
      </div>
    </>
  );
}

const FOLD_ROW = `group/fold flex h-6 w-full min-w-0 items-center gap-2 rounded-control text-left text-12 text-ink-2 transition-colors hover:text-ink ${HOVER_FILL}`;

/**
 * Tasks that finished while the page was open, folded like a turn's tool calls: "Merged 3 PRs", opened to list each one.
 * Pebble hops beside the line once when a task joins it, never again when the page opens.
 */
export function CheerGroup({ cheers, color, onOpen }: { cheers: readonly Cheer[]; color: string; onOpen: (key: string) => void }) {
  const scale = useMotionScale();
  const latest = cheers.at(-1)?.id ?? "";
  const [joined, setJoined] = useState("");
  const [hopping, setHopping] = useState("");
  if (latest !== joined) {
    setJoined(latest);
    setHopping(latest);
  }
  useEffect(() => {
    if (!hopping) return;
    const timer = window.setTimeout(() => setHopping(""), CHEER_MS);
    return () => window.clearTimeout(timer);
  }, [hopping]);
  const single = cheers.length === 1 ? cheers[0] : undefined;
  const icon =
    hopping && scale ? (
      <Mascot
        size={20}
        color={color}
        mood="happy"
        className="orchestrator-hop shrink-0"
        style={{ animationDuration: `${800 * scale}ms`, animationIterationCount: 3 }}
      />
    ) : (
      <CheerIcons cheers={cheers} />
    );
  return (
    <div data-orchestrator-cheer className="mt-3 flex min-w-0 flex-col px-1">
      {single ? (
        <button type="button" disabled={!single.key} className={`${FOLD_ROW} disabled:hover:text-ink-2`} onClick={() => single.key && onOpen(single.key)}>
          {icon}
          <span role="status" className="min-w-0 truncate">
            {cheerLabel(cheers)}
          </span>
        </button>
      ) : (
        <Fold lead={icon} label={cheerLabel(cheers)}>
          {cheers.map((cheer) => (
            <button
              key={cheer.id}
              type="button"
              disabled={!cheer.key}
              className={`flex h-6 w-full min-w-0 items-center gap-2 pl-1.5 text-left text-12 text-ink-2 hover:text-ink disabled:hover:text-ink-2 ${HOVER_FILL}`}
              onClick={() => cheer.key && onOpen(cheer.key)}
            >
              <span aria-hidden className={`flex shrink-0 ${cheer.merged ? "text-purple-ink" : "text-ink-3"}`}>
                <Icon icon={cheer.merged ? GitMergeIcon : Tick02Icon} size={12} />
              </span>
              <span className="min-w-0 truncate">{cheerLabel([cheer])}</span>
            </button>
          ))}
        </Fold>
      )}
    </div>
  );
}
