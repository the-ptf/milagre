import { useEffect, useEffectEvent, useRef, type Ref } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft01Icon, ArrowRight01Icon, ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import type { TaskCard } from "../../lib/orchestrator-board";
import type { ArtifactRef } from "../../model";
import { DesignThumb } from "../agents/ArtifactCard";
import { IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { ShortcutKeys } from "../primitives/ShortcutKeys";
import { CardBody, failedCard, kindIcon, useAnswerQueue, type Projects } from "./answer-queue";
import { useTaskDesigns } from "./task-designs";

const CAUGHT_UP_MS = 1100;

const editable = (target: EventTarget | null) => target instanceof HTMLElement && Boolean(target.closest("input, textarea, [contenteditable=true]"));

/** Beside the Orchestrator row: every task that needs the user, one at a time, answered with the composer's own question card. */
export function WaitingPanel({
  cards,
  projects,
  projectName,
  anchor,
  ref,
  onOpen,
  onOpenDesign,
  onClose,
  onPointerEnter,
  onPointerLeave,
}: {
  cards: readonly TaskCard[];
  projects: Projects;
  projectName: (path: string | null) => string;
  anchor: DOMRect;
  ref: Ref<HTMLDivElement>;
  onOpen: (card: TaskCard) => void;
  onOpenDesign: (card: TaskCard, design: ArtifactRef) => void;
  onClose: () => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
}) {
  const { shown, at, card, busy, error, step, key, move, act } = useAnswerQueue(cards);
  const designs = useTaskDesigns(card?.kind === "chat" ? card.key : null);
  const panel = useRef<HTMLDivElement | null>(null);
  const close = useEffectEvent(() => onClose());
  useEffect(() => {
    if (card) return;
    const timer = window.setTimeout(close, CAUGHT_UP_MS);
    return () => window.clearTimeout(timer);
  }, [card]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
      const inside = event.target instanceof Node && Boolean(panel.current?.contains(event.target));
      if (editable(event.target) && !inside) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close();
      } else if ((event.key === "ArrowRight" || event.key === "ArrowLeft") && !editable(event.target)) {
        event.preventDefault();
        move(event.key === "ArrowRight" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return createPortal(
    <div
      ref={(node) => {
        panel.current = node;
        if (typeof ref === "function") ref(node);
        else if (ref) ref.current = node;
      }}
      role="dialog"
      aria-label="Waiting on you"
      data-orchestrator-waiting
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      className="no-drag fixed z-[60] w-[360px] text-ink"
      style={{
        top: Math.max(8, Math.min(anchor.top - 6, window.innerHeight - 240)),
        left: anchor.right + 8,
        transformOrigin: "top left",
        animation: "pop-in var(--duration-base) var(--ease-enter) backwards",
      }}
    >
      <div className="overflow-hidden rounded-card bg-surface p-3 shadow-overlay">
        {card ? (
          <div
            key={key}
            className="grid grid-cols-[minmax(0,1fr)] gap-2.5"
            style={{ animation: `${step < 0 ? "waiting-in-back" : "waiting-in"} var(--duration-base) var(--ease-enter) backwards` }}
          >
            <div className="flex h-5 items-center gap-1.5 text-12 text-ink-3">
              <span className={`flex ${failedCard(card) ? "text-red" : "text-orange"}`}>
                <Icon icon={kindIcon(card)} size={14} />
              </span>
              <span className="min-w-0 flex-1 truncate font-semibold text-ink-2">{card.task.title}</span>
              {shown.length > 1 && (
                <>
                  <span className="tabular-nums">
                    {at + 1} of {shown.length}
                  </span>
                  <IconButton label="Previous" icon={ArrowLeft01Icon} size={20} variant="ghost" tooltip={false} onClick={() => move(-1)} />
                  <IconButton label="Next" icon={ArrowRight01Icon} size={20} variant="ghost" tooltip={false} onClick={() => move(1)} />
                </>
              )}
            </div>
            <CardBody card={card} projects={projects} busy={busy} act={act} />
            {card.key && designs.length > 0 && (
              <div data-orchestrator-designs className="flex flex-col gap-1">
                <span className="text-12 text-ink-3">{designs.length === 1 ? "1 design to review" : `${designs.length} designs to review`}</span>
                <div className="-mx-1 flex gap-1 overflow-x-auto">
                  {designs.map((design) => (
                    <DesignThumb key={design.id} chatId={card.key} design={design} size="small" onOpen={() => onOpenDesign(card, design)} />
                  ))}
                </div>
              </div>
            )}
            <InlineError size={12}>{error}</InlineError>
            <div className="flex items-center justify-between gap-2 text-12">
              <span className="min-w-0 truncate text-ink-3">{card.task.projectPath ? projectName(card.task.projectPath) : "No Project yet"}</span>
              {card.key && (
                <button
                  type="button"
                  onClick={() => onOpen(card)}
                  className="flex shrink-0 items-center gap-0.5 rounded-control text-accent-ink hover:underline"
                >
                  Open task Chat
                  <Icon icon={ArrowUpRight01Icon} size={12} />
                </button>
              )}
            </div>
          </div>
        ) : (
          <p className="py-1 text-13 text-ink">All caught up.</p>
        )}
      </div>
      {card && (
        <div className="mt-2 flex justify-center gap-4 text-11 text-ink-2">
          {shown.length > 1 && (
            <span className="flex items-center gap-1">
              <ShortcutKeys shortcut="←" /> <ShortcutKeys shortcut="→" /> move
            </span>
          )}
          <span className="flex items-center gap-1">
            <ShortcutKeys shortcut="Esc" /> close
          </span>
        </div>
      )}
    </div>,
    document.body,
  );
}
