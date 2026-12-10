import { ChatTitle } from "./ChatTitle";
import { type LinearIssue } from "@milagre/shared/linear";
import { SpinnerRing } from "../primitives/SpinnerRing";
import { Fragment, type ReactNode } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { AlertCircleIcon, BubbleChatIcon, Link04Icon, PinIcon, Pulse01Icon } from "@hugeicons/core-free-icons";
import type { LinkedEnd } from "./SidebarLinks";
import { formatLineCount, type ChatMark } from "@/lib/chat-list";
import type { DiffStat, PullRequest } from "@/model";
import { activityAgo } from "@milagre/shared/chat-row";
import { WorkspaceIcon } from "../WorkspaceIcon";
import { chatMarkTone, markToneClass, markLabel, MARK_ICON, MarkIcon } from "./ChatMarks";
import { LinearIssueChip, PullRequestChip } from "./ChatRowChips";
import type { RowComputer, SidebarRecent } from "./ChatRow";
import { computerIcon } from "./chat-row-parts";

const INBOX_STATUS: Record<Exclude<ChatMark, "idle" | "unread">, string> = {
  interrupted: "Interrupted",
  question: "Needs reply",
  waiting: "Needs approval",
  delegated: "On a Delegation",
  running: "Running",
  background: "In the background",
};

function inboxStatus(item: SidebarRecent): { label: string; tone: string } | null {
  const mark = item.mark ?? "idle";
  if (mark === "idle") return item.details?.failed ? { label: "Failed", tone: "text-red-ink" } : null;
  if (mark === "unread") return null;
  return { label: INBOX_STATUS[mark], tone: markToneClass[chatMarkTone(mark)] };
}

export function RowProjectIcon({
  image,
  initial = "",
  chats = false,
  small = false,
}: {
  image?: string | null;
  initial?: string;
  chats?: boolean;
  small?: boolean;
}) {
  const letter = initial.trim().slice(0, 1).toUpperCase() || "P";
  if (small && chats)
    return (
      <span aria-hidden data-chat-project-icon className="flex shrink-0 text-ink-4">
        <HugeiconsIcon icon={BubbleChatIcon} size={14} strokeWidth={1.8} color="currentColor" />
      </span>
    );
  return (
    <span
      aria-hidden
      data-chat-project-icon
      className={`sidebar-copy flex shrink-0 items-center justify-center overflow-hidden bg-ink text-10 font-semibold text-on-ink ${small ? "size-3.5 rounded-inline" : "size-5 rounded-chip"}`}
    >
      {chats ? <HugeiconsIcon icon={BubbleChatIcon} size={12} /> : <WorkspaceIcon src={image} fallback={letter} />}
    </span>
  );
}

function InboxMark({ item, lastAt, now }: { item: SidebarRecent; lastAt?: number; now: number }) {
  const mark = item.mark ?? "idle";
  const label = mark === "idle" || mark === "unread" ? "" : markLabel(mark, item.background);
  if (mark === "running" || mark === "background")
    return (
      <span data-slot="chat-mark" data-mark={mark} role="img" aria-label={label} title={label} className="flex w-4 justify-center">
        <SpinnerRing size={12} />
      </span>
    );
  if (mark in MARK_ICON)
    return (
      <span data-slot="chat-mark" data-mark={mark} role="img" aria-label={label} title={label} className="flex w-4 justify-center">
        <MarkIcon mark={mark as keyof typeof MARK_ICON} size={14} />
      </span>
    );
  return (
    <>
      {lastAt !== undefined && (
        <span
          data-chat-ago
          title={new Date(lastAt).toLocaleString()}
          className={`text-[length:calc(12px+var(--sidebar-delta))] leading-4 tabular-nums ${item.unread ? "font-medium text-ink" : "text-ink-3"}`}
        >
          {activityAgo(lastAt, now)}
        </span>
      )}
      {item.unread && <span data-slot="chat-mark" data-mark="unread" role="img" aria-label="Unread" title="Unread" className="size-2 rounded-full bg-accent" />}
      {!item.unread && item.details?.failed && (
        <span data-slot="chat-mark" data-mark="failed" role="img" aria-label="Failed" title="Failed" className="flex text-red">
          <HugeiconsIcon icon={AlertCircleIcon} size={14} strokeWidth={1.8} color="currentColor" />
        </span>
      )}
    </>
  );
}

const HOVER_CLEARANCE = {
  snoozable: "group-focus-within/row:pr-[78px] group-hover/row:pr-[78px]",
  plain: "group-focus-within/row:pr-[56px] group-hover/row:pr-[56px]",
};

function hasInboxMark(item: SidebarRecent, lastAt?: number) {
  return (item.mark ?? "idle") !== "idle" || lastAt !== undefined || Boolean(item.unread) || Boolean(item.details?.failed);
}

function titleClass(item: SidebarRecent) {
  const quiet = (item.mark ?? "idle") === "idle" && !item.unread && !item.details?.failed;
  return `min-w-0 truncate text-[length:calc(14px+var(--sidebar-delta))] leading-5 font-medium ${quiet ? "text-ink-2" : "text-ink"}`;
}

export function InboxTitleLine({
  item,
  linked,
  lastAt,
  now,
  hideTime,
  doneable,
  snoozable = false,
  menuOpen = false,
}: {
  item: SidebarRecent;
  linked: LinkedEnd[];
  lastAt?: number;
  now: number;
  hideTime: boolean;
  doneable: boolean;
  snoozable?: boolean;
  menuOpen?: boolean;
}) {
  const status = inboxStatus(item);
  const clearance =
    doneable && menuOpen
      ? snoozable
        ? "pr-[78px]"
        : "pr-[56px]"
      : doneable && !hideTime
        ? snoozable
          ? HOVER_CLEARANCE.snoozable
          : HOVER_CLEARANCE.plain
        : "";
  return (
    <span className="sidebar-copy flex min-w-0 flex-col">
      <span className={`flex h-5 min-w-0 items-center gap-1.5 ${clearance}`}>
        {item.pinned && (
          <span data-chat-pinned role="img" aria-label="Pinned" className="flex shrink-0 text-ink-4">
            <HugeiconsIcon icon={PinIcon} size={12} strokeWidth={1.8} color="currentColor" />
          </span>
        )}
        <span className={titleClass(item)}>
          <ChatTitle label={item.label} />
        </span>
        {linked.length > 0 && (
          <span
            data-chat-linked
            role="img"
            aria-label={`Linked to ${linked.map((end) => end.label).join(", ")}`}
            title={`Linked to ${linked.map((end) => end.label).join(", ")}`}
            className="flex shrink-0 text-ink-3"
          >
            <HugeiconsIcon icon={Link04Icon} size={12} strokeWidth={2} color="currentColor" />
          </span>
        )}
        {item.heartbeat && (
          <span data-chat-heartbeat role="img" aria-label={item.heartbeat} title="Heartbeat" className="flex shrink-0 text-ink-3">
            <HugeiconsIcon icon={Pulse01Icon} size={12} strokeWidth={2} color="currentColor" />
          </span>
        )}
        {hasInboxMark(item, lastAt) && (
          <span
            data-chat-time
            className={`ml-auto flex shrink-0 items-center gap-1.5 pl-2 transition-opacity duration-100 ${hideTime ? "opacity-0" : doneable ? "group-focus-within/row:hidden group-hover/row:hidden" : ""}`}
          >
            <InboxMark item={item} lastAt={lastAt} now={now} />
          </span>
        )}
      </span>
      {(status || item.unread) && <span className="sr-only">{[status?.label, item.unread ? "Unread" : ""].filter(Boolean).join(", ")}</span>}
    </span>
  );
}

function DiffStatText({ diff }: { diff: DiffStat }) {
  return (
    <span data-chat-diff className="shrink-0 tabular-nums">
      <span className="text-diff-add">+{formatLineCount(diff.added)}</span> <span className="text-diff-remove">−{formatLineCount(diff.removed)}</span>
    </span>
  );
}

export function InboxLine({
  item,
  project,
  projectImage,
  projectInitial,
  projectChats = false,
  linkProjects,
  pullRequests,
  linearIssue,
  diff,
  computer,
  archiving,
  active,
  waiting = 0,
  subchat = false,
  depth = 1,
  family,
}: {
  item: SidebarRecent;
  project: string;
  projectImage?: string | null;
  projectInitial?: string;
  projectChats?: boolean;
  linkProjects?: number;
  pullRequests: PullRequest[];
  linearIssue?: LinearIssue;
  diff?: DiffStat;
  computer?: RowComputer;
  archiving: boolean;
  active: boolean;
  waiting?: number;
  subchat?: boolean;
  depth?: number;
  family?: { count: number; folded: boolean; asking?: boolean; onToggle: () => void };
}) {
  const extra = (key: string, node: ReactNode) => (
    <Fragment key={key}>
      <span aria-hidden className="shrink-0 text-ink-4">
        ·
      </span>
      {node}
    </Fragment>
  );
  return (
    <div
      data-chat-prs
      data-chat-line
      className={`sidebar-copy pointer-events-none absolute ${subchat ? (depth > 1 ? "left-[52px]" : "left-9") : "left-5"} right-5 top-[30px] z-20 flex h-4 min-w-0 items-center gap-2 text-[length:calc(12px+var(--sidebar-delta))] leading-4 text-ink-3 ${archiving ? "opacity-30" : ""}`}
    >
      <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
        {linkProjects !== undefined && item.worktreeCount !== undefined ? (
          <span data-chat-project data-chat-link-projects className="flex min-w-0 shrink items-center gap-1.5">
            <HugeiconsIcon icon={Link04Icon} size={14} strokeWidth={1.8} color="currentColor" className="shrink-0 text-ink-4" />
            <span className="truncate">{linkProjects === 1 ? "1 Project" : `${linkProjects} Projects`}</span>
          </span>
        ) : (
          <span className="flex min-w-0 shrink items-center gap-1.5">
            <RowProjectIcon image={projectImage} initial={projectInitial ?? project} chats={projectChats} small />
            <span data-chat-project className="truncate">
              {project}
            </span>
          </span>
        )}
        {family && <FamilyBadge item={item} family={family} archiving={archiving} />}
        {linearIssue && extra("linear", <LinearIssueChip issue={linearIssue} inbox />)}
        {diff && extra("diff", <DiffStatText diff={diff} />)}
        {computer && (
          <span
            data-chat-computer
            className={`ml-0.5 flex min-w-0 shrink items-center gap-1 ${computer.offline ? "text-orange-ink" : active ? "text-ink-2" : "transition-colors group-hover/row:text-ink-2"}`}
          >
            <HugeiconsIcon icon={computerIcon(computer)} size={12} strokeWidth={1.8} color="currentColor" className="shrink-0" />
            <span className="truncate">{computer.offline ? `${computer.name}, offline` : computer.name}</span>
          </span>
        )}
        {waiting > 0 &&
          extra(
            "waiting",
            <span data-chat-waiting className="shrink-0 text-orange-ink">
              {waiting} waiting
            </span>,
          )}
      </span>
      {pullRequests.length > 0 && <PullRequestChip pr={pullRequests[0]!} item={item} labelled={false} edge count={pullRequests.length} />}
    </div>
  );
}

export function FamilyBadge({
  item,
  family,
  archiving,
  className = "",
}: {
  item: SidebarRecent;
  family: { count: number; folded: boolean; asking?: boolean; onToggle: () => void };
  archiving: boolean;
  className?: string;
}) {
  const fill = family.asking ? "var(--orange)" : family.folded ? "var(--line-strong)" : "var(--accent-tint)";
  return (
    <button
      type="button"
      data-subchat-toggle
      data-subchat-badge
      data-asking={family.asking || undefined}
      aria-expanded={!family.folded}
      aria-label={`${family.folded ? "Show" : "Hide"} ${family.count} subchat${family.count === 1 ? "" : "s"} of ${item.label}${family.asking ? ", one needs you" : ""}`}
      onClick={(event) => {
        event.stopPropagation();
        family.onToggle();
      }}
      style={{ backgroundImage: `linear-gradient(${fill}, ${fill})` }}
      className={`sidebar-copy pointer-events-auto ${className.includes("absolute") ? "" : "relative"} flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-surface px-1 text-10 font-semibold tabular-nums transition-colors before:absolute before:-inset-1 focus-visible:outline-2 ${
        family.asking ? "text-black" : family.folded ? "text-ink" : "text-accent-ink"
      } ${archiving ? "opacity-30" : ""} ${className}`}
    >
      {family.count}
    </button>
  );
}
