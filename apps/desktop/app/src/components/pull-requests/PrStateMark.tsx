import type { CSSProperties } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  Alert02Icon,
  Cancel01Icon,
  DashedLineCircleIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  PencilEdit02Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { PULL_REQUEST_BADGES, pullRequestBadge, type PullRequestBadge, type PullRequestListItem } from "@milagre/shared/pull-request-list";
import { Icon, type IconSize } from "../primitives/Icon";

export function stateGlyph(row: Pick<PullRequestListItem, "state" | "isDraft">): { icon: IconSvgElement; className: string; label: string } {
  if (row.state === "MERGED") return { icon: GitMergeIcon, className: "text-purple", label: "Merged" };
  if (row.state === "CLOSED") return { icon: GitPullRequestClosedIcon, className: "text-red", label: "Closed" };
  if (row.isDraft) return { icon: GitPullRequestDraftIcon, className: "text-ink-4", label: "Draft" };
  return { icon: GitPullRequestIcon, className: "text-green", label: "Open" };
}

const BADGE: Record<PullRequestBadge, { icon: IconSvgElement; className: string }> = {
  conflict: { icon: Alert02Icon, className: "bg-red text-on-red" },
  failed: { icon: Cancel01Icon, className: "bg-red text-on-red" },
  changes: { icon: PencilEdit02Icon, className: "bg-orange text-on-orange" },
  running: { icon: DashedLineCircleIcon, className: "bg-page text-orange" },
  ready: { icon: Tick02Icon, className: "bg-green text-on-green" },
};

/** A PR's state icon with the one thing it most needs as a badge at its corner: conflicts, failed checks, changes asked, checks running or ready. */
export function StateMark({
  row,
  size = 18,
}: {
  row: Pick<PullRequestListItem, "state" | "isDraft" | "mergeable" | "checks" | "reviewDecision">;
  size?: IconSize;
}) {
  const glyph = stateGlyph(row);
  const badge = pullRequestBadge(row);
  const label = badge ? `${glyph.label}, ${PULL_REQUEST_BADGES[badge].toLowerCase()}` : glyph.label;
  return (
    <span
      data-pr-state={glyph.label.toLowerCase()}
      data-pr-badge={badge ?? undefined}
      role="img"
      aria-label={label}
      title={label}
      className={`relative flex shrink-0 ${glyph.className}`}
    >
      <Icon icon={glyph.icon} size={size} />
      {badge && (
        <span
          className={`absolute -right-1.5 -bottom-1.5 flex size-[13px] items-center justify-center rounded-full ring-2 ring-page ${BADGE[badge].className}`}
        >
          <HugeiconsIcon
            icon={BADGE[badge].icon}
            size={badge === "running" ? 13 : 9}
            strokeWidth={badge === "running" ? 2 : 2.4}
            color="currentColor"
            aria-hidden
          />
        </span>
      )}
    </span>
  );
}

const labelStyle = (color: string) => ({ "--label": `#${color}` }) as CSSProperties;

export function LabelPill({ name, color }: { name: string; color: string }) {
  return (
    <span
      data-pr-label={name}
      style={labelStyle(color)}
      className="pr-label inline-flex h-5 max-w-36 shrink-0 items-center gap-1 rounded-full px-2 text-11 font-medium"
    >
      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current" />
      <span className="truncate">{name}</span>
    </span>
  );
}
