import { useState } from "react";
import { Calendar03Icon, File01Icon, GitMergeIcon, GitPullRequestIcon, Link01Icon, Message01Icon, Ticket01Icon } from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import type { ReplyCard, ReplyCardKind, ReplySource } from "@milagre/shared/orchestrator-cards";
import type { BoardMergeTarget } from "@milagre/shared/pr-blockers";
import { bridgeForKey } from "../../lib/computer-bridge";
import { taskScope, type TaskCard } from "../../lib/orchestrator-board";
import { startTaskNow } from "../../lib/orchestrator-store";
import { undoHistory } from "../../lib/undo-history";
import { Button, buttonClass } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { ANGELO_COLUMN, BUBBLE } from "./BriefCard";

const KIND_ICON: Record<ReplyCardKind, IconSvgElement> = {
  issue: Ticket01Icon,
  event: Calendar03Icon,
  message: Message01Icon,
  pr: GitPullRequestIcon,
  file: File01Icon,
  link: Link01Icon,
};

async function merge(card: TaskCard, target: BoardMergeTarget) {
  const result = (await bridgeForKey(taskScope(card.task) ?? "").pr.merge({ cwd: target.cwd, number: target.number, method: "squash" })) as {
    ok?: boolean;
    message?: string;
  };
  if (result && result.ok === false) throw new Error(result.message ?? "GitHub didn't merge it.");
}

/** A row's PR action: Merge (asking once more) when it can merge now, else Open PR on GitHub. */
export function PullRequestAction({ card }: { card: TaskCard }) {
  const target = card.mergeTarget;
  const [state, setState] = useState<"idle" | "confirm" | "busy">("idle");
  if (!target) return null;
  if (!target.ready)
    return (
      <a href={target.url} target="_blank" rel="noreferrer" className={`${buttonClass({ variant: "quiet", size: 24 })} shrink-0`}>
        Open PR
      </a>
    );
  return (
    <Button
      variant={state === "confirm" ? "primary" : "secondary"}
      size={24}
      disabled={state === "busy"}
      className="shrink-0 gap-1"
      onClick={() => {
        if (state === "idle") return setState("confirm");
        setState("busy");
        void merge(card, target).then(
          () => setState("idle"),
          (error: Error) => {
            setState("idle");
            undoHistory.notify(`Couldn't merge #${target.number}: ${error.message}`);
          },
        );
      }}
    >
      <Icon icon={GitMergeIcon} size={12} />
      {state === "confirm" ? "Confirm merge" : state === "busy" ? "Merging…" : "Merge"}
    </Button>
  );
}

/** Under a reply's task rows: one button for what several of them share, merging their PRs or starting them. */
export function BulkActions({ cards }: { cards: readonly TaskCard[] }) {
  const ready = cards.filter((card) => card.mergeTarget?.ready);
  const waiting = cards.filter((card) => card.task.state === "waiting");
  const [state, setState] = useState<"idle" | "confirm" | "busy">("idle");
  if (ready.length < 2 && waiting.length < 2) return null;
  const merging = ready.length >= 2;
  const label = merging ? `Merge all ${ready.length}` : `Start all ${waiting.length}`;
  const run = async () => {
    const failed: string[] = [];
    for (const card of merging ? ready : waiting) {
      try {
        if (merging && card.mergeTarget) await merge(card, card.mergeTarget);
        else await startTaskNow(card.task.id);
      } catch {
        failed.push(card.task.title);
      }
    }
    if (failed.length) undoHistory.notify(`Couldn't ${merging ? "merge" : "start"} ${failed.join(", ")}`);
  };
  return (
    <div className="flex items-center gap-2 self-start pl-1">
      <Button
        variant={state === "confirm" ? "primary" : "secondary"}
        size={28}
        disabled={state === "busy"}
        className="gap-1.5"
        onClick={() => {
          if (merging && state === "idle") return setState("confirm");
          setState("busy");
          void run().finally(() => setState("idle"));
        }}
      >
        {merging && <Icon icon={GitMergeIcon} size={14} />}
        {state === "confirm" ? `Confirm: merge ${ready.length} PRs` : state === "busy" ? (merging ? "Merging…" : "Starting…") : label}
      </Button>
      {state === "confirm" && (
        <Button variant="quiet" size={28} onClick={() => setState("idle")}>
          Cancel
        </Button>
      )}
    </div>
  );
}

/** What the Orchestrator's own Chat put under its answer: issues, events, messages, PRs, files and pages, one row each. */
export function ReplyCards({ cards }: { cards: readonly ReplyCard[] }) {
  return (
    <div data-reply-cards className={`flex w-full ${ANGELO_COLUMN} flex-col divide-y divide-line self-start overflow-hidden bg-surface`} style={BUBBLE}>
      {cards.map((card) => {
        const key = `${card.kind}:${card.url ?? card.title}`;
        const body = (
          <>
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-field text-ink-2">
              <Icon icon={KIND_ICON[card.kind]} size={14} />
            </span>
            <span className="grid min-w-0 flex-1">
              <span className="truncate text-13 font-medium text-ink">{card.title}</span>
              {card.detail && <span className="truncate text-12 text-ink-3">{card.detail}</span>}
            </span>
            {card.status && <span className="shrink-0 rounded-full bg-field px-2 py-0.5 text-12 text-ink-2">{card.status}</span>}
          </>
        );
        const row = "flex min-h-12 w-full items-center gap-2.5 px-4 py-2 text-left";
        return card.url ? (
          <a key={key} href={card.url} target="_blank" rel="noreferrer" className={`${row} transition-colors hover:bg-hover`}>
            {body}
          </a>
        ) : (
          <div key={key} className={row}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

/** Where an answer came from, as small chips that open in the browser. */
export function SourceChips({ sources }: { sources: readonly ReplySource[] }) {
  return (
    <div data-reply-sources className={`flex ${ANGELO_COLUMN} flex-wrap gap-1.5 self-start`}>
      {sources.map((source) => (
        <a
          key={source.url}
          href={source.url}
          target="_blank"
          rel="noreferrer"
          title={source.url}
          className="flex h-6 max-w-[220px] items-center gap-1 rounded-full bg-field px-2 text-12 text-ink-2 transition-colors hover:text-ink"
        >
          <Icon icon={Link01Icon} size={12} />
          <span className="truncate">{source.title}</span>
        </a>
      ))}
    </div>
  );
}
