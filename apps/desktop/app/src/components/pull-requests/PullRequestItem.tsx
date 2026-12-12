import { useEffect, useRef } from "react";
import { Alert02Icon, BubbleChatIcon, Layers01Icon, Message01Icon, UserCheck01Icon, UserIcon, UserRemove01Icon } from "@hugeicons/core-free-icons";
import { findingsLabel, type ReviewCounts } from "@milagre/shared/pr-review";
import { pullRequestBadge, pullRequestBadgeShows, type PullRequestRow } from "@milagre/shared/pull-request-list";
import { age } from "../../lib/pull-request-view";
import { Avatar } from "../changes/pr/Properties";
import { Counts } from "../changes/DiffIndicators";
import { Icon } from "../primitives/Icon";
import { Skeleton } from "../primitives/Skeleton";
import { ChecksHover } from "./ChecksHover";
import { LabelPill, StateMark } from "./PrStateMark";

const INTENT_MS = 120;
const LABELS_SHOWN = 2;
const NO_LINK = { up: false, down: false };

export type ItemComputer = { name: string; offline: boolean } | null;

function ReviewIcon({ row }: { row: PullRequestRow }) {
  if (row.reviewDecision === "APPROVED")
    return (
      <span data-pr-row-review="approved" title="Approved" className="flex text-green">
        <Icon icon={UserCheck01Icon} size={16} />
      </span>
    );
  if (row.reviewDecision === "CHANGES_REQUESTED")
    return (
      <span data-pr-row-review="changes" title="Changes requested" className="flex text-red">
        <Icon icon={UserRemove01Icon} size={16} />
      </span>
    );
  if (row.reviewDecision === "REVIEW_REQUIRED" || row.reviewRequested)
    return (
      <span data-pr-row-review="required" title={row.reviewRequested ? "Your review is requested" : "Review required"} className="flex text-ink-4">
        <Icon icon={UserIcon} size={16} />
      </span>
    );
  return null;
}

/** What the row's right side says: conflicts, Angelo's findings, checks, review and size, less what the state mark's badge already shows; faded once the PR is done. */
function StatusCluster({ row, findings, narrow }: { row: PullRequestRow; findings?: ReviewCounts; narrow: boolean }) {
  const open = row.state === "OPEN";
  const shown = pullRequestBadgeShows(pullRequestBadge(row));
  return (
    <span data-pr-row-status className={`flex shrink-0 items-center gap-2.5 ${open ? "" : "opacity-60"}`}>
      {open && row.mergeable === "CONFLICTING" && !shown.conflict && (
        <span data-pr-row-conflict title="Conflicts" className="flex text-red">
          <Icon icon={Alert02Icon} size={16} />
        </span>
      )}
      {Boolean(findings?.open) && (
        <span data-pr-row-findings title={findingsLabel(findings!.open)} className="flex items-center gap-1 text-12 font-medium text-orange-ink tabular-nums">
          <Icon icon={Message01Icon} size={16} className="text-orange" />
          {findings!.open}
        </span>
      )}
      {!shown.checks && <ChecksHover row={row} />}
      {!shown.review && <ReviewIcon row={row} />}
      {!narrow &&
        (row.statsPending ? (
          <span data-pr-row-sizes-pending className="w-20" />
        ) : (
          <Counts added={row.additions} removed={row.deletions} className="w-20 justify-end" />
        ))}
    </span>
  );
}

/** One PR in the list: its state with a badge, title and labels, where it lives and when it moved, then its status. */
export function PullRequestItem({
  row,
  findings,
  selected,
  narrow,
  computer,
  stackedOn,
  link = NO_LINK,
  now,
  onSelect,
  onIntent,
  onOpenChat,
}: {
  row: PullRequestRow;
  findings?: ReviewCounts;
  selected: boolean;
  narrow: boolean;
  computer: ItemComputer;
  stackedOn?: number;
  link?: { up: boolean; down: boolean };
  now: number;
  onSelect: () => void;
  onIntent?: () => void;
  onOpenChat: (chat: PullRequestRow["chats"][number]) => void;
}) {
  const intent = useRef<number | undefined>(undefined);
  const rest = () => {
    window.clearTimeout(intent.current);
    if (onIntent) intent.current = window.setTimeout(onIntent, INTENT_MS);
  };
  const leave = () => window.clearTimeout(intent.current);
  useEffect(() => leave, []);
  const chat = row.chats[0];
  const updated = age(row.updatedAt, now);
  const done = row.state !== "OPEN";
  return (
    <div
      data-pr-row={row.url}
      data-selected={selected || undefined}
      data-offline={row.offline || undefined}
      onClick={onSelect}
      onPointerEnter={rest}
      onPointerLeave={leave}
      onFocus={rest}
      onBlur={leave}
      className={`flex min-h-[58px] cursor-pointer items-center gap-3 rounded-control px-4 py-2 transition-colors ${selected ? "bg-hover-2" : "hover:bg-hover"} ${row.offline ? "opacity-60" : ""}`}
    >
      <span className="relative flex w-[18px] shrink-0 items-center justify-center self-stretch">
        {link.up && <span aria-hidden className="absolute -top-2 bottom-1/2 left-1/2 mb-3 w-0.5 -translate-x-1/2 rounded-full bg-ink-4" />}
        <StateMark row={row} />
        {link.down && <span aria-hidden className="absolute top-1/2 -bottom-2 left-1/2 mt-4 w-0.5 -translate-x-1/2 rounded-full bg-ink-4" />}
      </span>
      <span className="grid min-w-0 flex-1 gap-1">
        <span className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            aria-current={selected || undefined}
            onClick={(event) => {
              event.stopPropagation();
              onSelect();
            }}
            className={`min-w-0 truncate text-left text-13 font-medium focus-visible:-outline-offset-2 ${done ? "text-ink-2" : "text-ink"}`}
          >
            {row.title}
          </button>
          {row.labels.slice(0, LABELS_SHOWN).map((label) => (
            <LabelPill key={label.name} name={label.name} color={label.color} />
          ))}
          {row.labels.length > LABELS_SHOWN && <span className="shrink-0 text-11 text-ink-3">+{row.labels.length - LABELS_SHOWN}</span>}
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-12 whitespace-nowrap text-ink-3">
          {row.author && <Avatar login={row.author.login} size={16} />}
          <span className="truncate">
            {row.repo.split("/").pop()} <span className="tabular-nums">#{row.number}</span>
          </span>
          {stackedOn !== undefined && (
            <span data-pr-row-stacked={stackedOn} className="flex shrink-0 items-center gap-1">
              <Icon icon={Layers01Icon} size={12} />
              on #{stackedOn}
            </span>
          )}
          {row.author && (
            <>
              <span aria-hidden>·</span>
              <span className="truncate">{row.author.login}</span>
            </>
          )}
          {updated && (
            <>
              <span aria-hidden>·</span>
              <span className="shrink-0 tabular-nums">{updated}</span>
            </>
          )}
          {chat && (
            <>
              <span aria-hidden>·</span>
              <button
                type="button"
                data-pr-row-chat
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenChat(chat);
                }}
                className="flex min-w-0 items-center gap-1 rounded-chip text-ink-2 transition-colors hover:text-ink"
              >
                <Icon icon={BubbleChatIcon} size={12} className="shrink-0" />
                <span className="truncate">{chat.title || "Chat"}</span>
              </button>
            </>
          )}
          {computer && (
            <>
              <span aria-hidden>·</span>
              <span data-pr-row-computer className="truncate">
                {computer.offline ? `${computer.name} (offline)` : computer.name}
              </span>
            </>
          )}
        </span>
      </span>
      <StatusCluster row={row} findings={findings} narrow={narrow} />
    </div>
  );
}

export function PullRequestItemSkeleton() {
  return (
    <div className="flex min-h-[58px] items-center gap-3 px-4 py-2">
      <Skeleton className="size-[18px] rounded-full" />
      <span className="grid flex-1 gap-1.5">
        <Skeleton className="h-3.5 w-2/3" />
        <Skeleton secondary className="h-3 w-1/3" />
      </span>
    </div>
  );
}
