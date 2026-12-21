import { useEffect, useRef, useState, type ReactNode } from "react";
import type { IconSvgElement } from "@hugeicons/react";
import {
  Alert02Icon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  CircleIcon,
  Clock01Icon,
  DashedLineCircleIcon,
  GitBranchIcon,
  GitMergeIcon,
  Layers01Icon,
  SparklesIcon,
  UserCheck01Icon,
  UserIcon,
  UserRemove01Icon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import type { PrReview } from "@milagre/shared/pr-review";
import { reviewCounts } from "@milagre/shared/pr-review";
import type { PullRequestListCheck, PullRequestRow } from "@milagre/shared/pull-request-list";
import {
  checksRow,
  conflictsRow,
  primaryAction,
  reviewsRow,
  type MergeMethod,
  type PullRequestCheck,
  type PullRequestDetail,
  type StatusRow,
} from "@milagre/shared/pull-request-review";
import { ipcErrorMessage } from "@milagre/shared/result";
import { bridgeFor } from "../../lib/computer-bridge";
import { MERGE_METHODS, readMergeMethod, saveMergeMethod } from "../../lib/pull-request-view";
import { Avatar } from "../changes/pr/Properties";
import type { PullRequestReview } from "../changes/usePullRequest";
import { Icon } from "../primitives/Icon";
import { MenuLabel, MenuRow, MenuSeparator, Popover } from "../primitives/Popover";
import { SpinnerRing } from "../primitives/SpinnerRing";
import { Mascot } from "../orchestrator/Mascot";
import { checkDuration, CHECK_LOOK } from "./ChecksHover";
import { stateGlyph } from "./PrStateMark";
import { ReviewFindings } from "./ReviewFindings";
import type { ReviewForMe } from "./PullRequestPane";

const TONE: Record<StatusRow["tone"], string> = { pass: "text-green", fail: "text-red", running: "text-orange", none: "text-ink-3" };
const CHECKS_ICON: Record<StatusRow["tone"], IconSvgElement | null> = {
  pass: CheckmarkCircle02Icon,
  fail: CancelCircleIcon,
  running: null,
  none: CircleIcon,
};
const REVIEWS_ICON: Record<StatusRow["tone"], IconSvgElement> = { pass: UserCheck01Icon, fail: UserRemove01Icon, running: UserIcon, none: UserIcon };
const OUTCOME: Record<PullRequestCheck["outcome"], PullRequestListCheck["state"]> = {
  pass: "pass",
  fail: "fail",
  running: "running",
  skipped: "skipped",
  neutral: "neutral",
};
const VERDICT: Record<string, string> = {
  APPROVED: "Approved",
  CHANGES_REQUESTED: "Changes requested",
  COMMENTED: "Commented",
  REQUESTED: "Review pending",
  DISMISSED: "Dismissed",
};

/** Merge, auto-merge and draft for one PR through its review's writes; merging asks once more for four seconds. */
export function usePrMerge(pr: PullRequestDetail, review: PullRequestReview) {
  const [method, setMethod] = useState<MergeMethod>(() => readMergeMethod(pr.url));
  const [confirming, setConfirming] = useState<"merge" | "admin" | null>(null);
  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirming]);
  return {
    method,
    confirming,
    busy: review.busy !== null || !review.verified,
    pick: (next: MergeMethod) => {
      setMethod(next);
      saveMergeMethod(pr.url, next);
    },
    merge: (admin = false) => {
      const step = admin ? "admin" : "merge";
      if (confirming !== step) return setConfirming(step);
      setConfirming(null);
      void review.write("merge", (bridge, cwd, number) => bridge.merge({ cwd, number, method, admin, head: pr.headRefOid }));
    },
    auto: (on: boolean) =>
      void review.write("auto", (bridge, cwd, number) =>
        bridge.merge({ cwd, number, method, ...(on ? { auto: true, head: pr.headRefOid } : { disableAuto: true }) }),
      ),
    draft: (draft: boolean) => void review.write("ready", (bridge, cwd, number) => bridge.ready({ cwd, number, ...(draft ? { draft: true } : {}) })),
  };
}

export type PrMerge = ReturnType<typeof usePrMerge>;

function CardRow({
  icon,
  tone,
  title,
  trailing,
  children,
  onOpen,
  ...data
}: {
  icon: IconSvgElement | null;
  tone: string;
  title: string;
  trailing?: ReactNode;
  children?: ReactNode;
  onOpen?: () => void;
} & { [key: `data-${string}`]: string | undefined }) {
  const [open, setOpen] = useState(false);
  const body = (
    <>
      {icon ? <Icon icon={icon} size={18} className={`shrink-0 ${tone}`} /> : <SpinnerRing size={18} color="var(--orange)" />}
      <span className="min-w-0 flex-1 truncate text-13 font-medium text-ink">{title}</span>
      {typeof trailing === "string" ? <span className="shrink-0 text-12 text-ink-3 tabular-nums">{trailing}</span> : trailing}
      {children !== undefined && <Icon icon={open ? ArrowUp01Icon : ArrowDown01Icon} size={14} className="shrink-0 text-ink-3" />}
    </>
  );
  return (
    <div {...data} className="border-t border-line first:border-t-0">
      {children !== undefined ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            if (!open) onOpen?.();
            setOpen((value) => !value);
          }}
          className="flex h-12 w-full items-center gap-3 px-4 text-left transition-colors hover:bg-hover"
        >
          {body}
        </button>
      ) : (
        <div className="flex h-12 items-center gap-3 px-4">{body}</div>
      )}
      {open && <div className="flex flex-col gap-1 pr-4 pb-3 pl-[46px]">{children}</div>}
    </div>
  );
}

type Runs = { status: "idle" | "loading" } | { status: "error"; message: string } | { status: "ready"; checks: PullRequestListCheck[] };

function ChecksRow({ pr, row }: { pr: PullRequestDetail; row?: PullRequestRow }) {
  const status = checksRow(pr.checks);
  const [runs, setRuns] = useState<Runs>({ status: "idle" });
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const read = () => {
    if (!row || runs.status === "loading") return;
    setRuns({ status: "loading" });
    Promise.resolve()
      .then(() => bridgeFor(row.computerId).readPullRequestChecks({ repo: row.repo, number: row.number }))
      .then(
        (checks) => live.current && setRuns({ status: "ready", checks }),
        (failure: unknown) => live.current && setRuns({ status: "error", message: ipcErrorMessage(failure) }),
      );
  };
  const checks: PullRequestListCheck[] =
    runs.status === "ready"
      ? runs.checks
      : pr.checks.map((check) => ({
          name: check.name,
          workflow: check.workflow ?? null,
          state: OUTCOME[check.outcome],
          url: check.url ?? null,
          startedAt: null,
          completedAt: null,
        }));
  return (
    <CardRow
      data-pr-status-checks={status.tone}
      icon={CHECKS_ICON[status.tone]}
      tone={TONE[status.tone]}
      title={status.title}
      trailing={status.trailing}
      onOpen={read}
    >
      {runs.status === "error" && <p className="text-12 text-red-ink">{runs.message}</p>}
      {checks.map((check) => (
        <button
          key={`${check.workflow ?? ""}/${check.name}/${check.url ?? ""}`}
          type="button"
          data-pr-check={check.state}
          disabled={!check.url}
          onClick={() => check.url && window.open(check.url, "_blank", "noopener,noreferrer")}
          className="-mx-2 flex h-7 items-center gap-2 rounded-chip px-2 text-left text-12 text-ink-2 transition-colors not-disabled:hover:bg-hover not-disabled:hover:text-ink"
        >
          {check.state === "running" ? (
            <SpinnerRing size={14} color="var(--orange)" />
          ) : (
            <Icon icon={CHECK_LOOK[check.state].icon} size={14} className={`shrink-0 ${CHECK_LOOK[check.state].className}`} />
          )}
          <span className="min-w-0 flex-1 truncate">
            {check.workflow && <span className="text-ink-3">{check.workflow} / </span>}
            {check.name}
          </span>
          {runs.status === "loading" && check.state !== "running" ? (
            <SpinnerRing size={12} />
          ) : (
            <span className="shrink-0 text-11 text-ink-3 tabular-nums">{checkDuration(check)}</span>
          )}
        </button>
      ))}
      {checks.length === 0 && <p className="text-12 text-ink-3">No checks on the head commit.</p>}
    </CardRow>
  );
}

function StackRow({ stack, number }: { stack: { items: PullRequestRow[]; position: number; base: string }; number: number }) {
  return (
    <CardRow
      data-pr-status-stack={String(stack.position)}
      icon={Layers01Icon}
      tone="text-ink-2"
      title="Stack"
      trailing={`${stack.position} of ${stack.items.length}`}
    >
      {stack.items.map((item) => {
        const glyph = stateGlyph(item);
        return (
          <span key={item.url} className={`flex h-7 items-center gap-2 text-12 ${item.number === number ? "font-semibold text-ink" : "text-ink-2"}`}>
            <Icon icon={glyph.icon} size={14} className={`shrink-0 ${glyph.className}`} />
            <span className="min-w-0 truncate">
              #{item.number} {item.title}
            </span>
          </span>
        );
      })}
      <span className="flex h-7 items-center gap-2 font-mono text-11 text-ink-3">
        <Icon icon={GitBranchIcon} size={14} className="shrink-0" />
        {stack.base}
      </span>
    </CardRow>
  );
}

function ReviewsRow({ pr }: { pr: PullRequestDetail }) {
  const status = reviewsRow(pr);
  return (
    <CardRow data-pr-status-reviews={status.tone} icon={REVIEWS_ICON[status.tone]} tone={TONE[status.tone]} title={status.title} trailing={status.trailing}>
      {pr.reviewers.map((reviewer) => (
        <span key={reviewer.login} data-pr-reviewer={reviewer.state} className="flex h-7 items-center gap-2 text-12">
          <Avatar login={reviewer.login} team={reviewer.team} size={18} />
          <span className="min-w-0 flex-1 truncate text-ink">{reviewer.login}</span>
          <span className="shrink-0 text-ink-3">
            {VERDICT[reviewer.state]}
            {reviewer.stale ? ", before the last push" : ""}
          </span>
        </span>
      ))}
      {pr.reviewers.length === 0 && <p className="text-12 text-ink-3">No reviewers yet.</p>}
    </CardRow>
  );
}

function AgentRow({ report, sourceComputer, review }: { report: PrReview | null; sourceComputer?: string; review: ReviewForMe | null }) {
  const name = review?.name || "Angelo";
  if (report && sourceComputer) {
    const open = reviewCounts(report).open;
    return (
      <CardRow
        data-pr-review-agent="reviewed"
        icon={SparklesIcon}
        tone="text-orange"
        title={open ? `${name} found ${open} ${open === 1 ? "thing" : "things"}` : `${name} found nothing open`}
        trailing="Review"
      >
        <ReviewFindings review={report} bridge={bridgeFor(sourceComputer)} />
      </CardRow>
    );
  }
  if (!review) return null;
  return (
    <CardRow
      data-pr-review-agent={review.reviewing ? "reviewing" : "idle"}
      icon={SparklesIcon}
      tone="text-ink-3"
      title={review.reviewing ? review.busyLabel : "Not reviewed yet"}
      trailing={
        review.reviewing ? (
          <SpinnerRing size={14} />
        ) : (
          <button
            type="button"
            data-pr-review-agent-start
            onClick={(event) => review.onReview(event.currentTarget)}
            className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-surface pr-3 pl-1 text-12 font-medium whitespace-nowrap text-ink shadow-btn transition-[color,background-color,scale] hover:bg-hover active:scale-press"
          >
            <Mascot size={18} color={review.color} still />
            Review for me
          </button>
        )
      }
    />
  );
}

const PRIMARY = {
  auto: { title: "Merge when ready", icon: Clock01Icon, filled: false },
  waiting: { title: "Merges when ready", icon: Clock01Icon, filled: false },
  resolve: { title: "Resolve conflicts", icon: Wrench01Icon, filled: false },
  ready: { title: "Ready for review", icon: CheckmarkCircle02Icon, filled: true },
} as const;

function MergeButton({ pr, merge }: { pr: PullRequestDetail; merge: PrMerge }) {
  const chevron = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const kind = primaryAction(pr);
  if (!kind) return null;
  const method = MERGE_METHODS.find((entry) => entry.value === merge.method) ?? MERGE_METHODS[0]!;
  const admin = merge.confirming === "admin";
  const look = admin
    ? { title: "Confirm merge anyway", icon: GitMergeIcon, filled: true }
    : kind === "merge"
      ? { title: merge.confirming === "merge" ? "Confirm merge" : method.action, icon: GitMergeIcon, filled: true }
      : PRIMARY[kind];
  const fill = admin ? "bg-red-ink text-on-red" : look.filled ? "bg-ink text-on-ink hover:bg-ink/90" : "bg-field text-ink hover:bg-hover-2";
  const press = () => {
    if (admin) merge.merge(true);
    else if (kind === "merge") merge.merge();
    else if (kind === "auto") merge.auto(true);
    else if (kind === "resolve") window.open(`${pr.url}/conflicts`, "_blank", "noopener,noreferrer");
    else if (kind === "ready") merge.draft(false);
  };
  const split = kind !== "ready" && kind !== "resolve";
  const close = () => setMenu(false);
  return (
    <div data-pr-merge-button={kind} className="flex h-9 overflow-hidden rounded-control">
      <button
        type="button"
        data-pr-merge={kind}
        disabled={merge.busy || kind === "waiting"}
        onClick={press}
        className={`flex flex-1 items-center justify-center gap-2 text-13 font-semibold transition-colors disabled:opacity-60 ${fill}`}
      >
        {merge.busy ? <SpinnerRing size={14} /> : <Icon icon={look.icon} size={16} />}
        {look.title}
      </button>
      {split && (
        <>
          <span aria-hidden className={`w-px ${look.filled ? "bg-on-ink/30" : "bg-line-strong"}`} />
          <button
            ref={chevron}
            type="button"
            data-pr-merge-options
            aria-label="Merge options"
            aria-haspopup="menu"
            aria-expanded={menu}
            onClick={() => setMenu((shown) => !shown)}
            className={`flex w-10 items-center justify-center transition-colors ${fill}`}
          >
            <Icon icon={ArrowDown01Icon} size={16} />
          </button>
        </>
      )}
      {menu && (
        <Popover anchor={chevron} align="end" width={240} label="Merge options" onClose={close}>
          <MenuLabel>Merge method</MenuLabel>
          {MERGE_METHODS.map((entry) => (
            <MenuRow
              key={entry.value}
              role="menuitemradio"
              checked={entry.value === merge.method}
              title={entry.label}
              onClick={() => {
                close();
                merge.pick(entry.value);
              }}
            />
          ))}
          {(kind === "auto" || pr.autoMerge) && <MenuSeparator />}
          {kind === "auto" && (
            <MenuRow
              title="Merge when ready"
              onClick={() => {
                close();
                merge.auto(true);
              }}
            />
          )}
          {pr.autoMerge && (
            <MenuRow
              title="Turn off auto-merge"
              onClick={() => {
                close();
                merge.auto(false);
              }}
            />
          )}
          {kind === "auto" && pr.viewerCanMergeAsAdmin && (
            <MenuRow
              danger
              title="Merge anyway"
              subtitle="Skips the rules that block it"
              onClick={() => {
                close();
                merge.merge(true);
              }}
            />
          )}
        </Popover>
      )}
    </div>
  );
}

/** Overview's status card: checks, the stack, reviews, Angelo's review and conflicts, with the split merge button inside at the bottom. */
export function PrStatusCard({
  pr,
  row,
  merge,
  stack,
  report,
  sourceComputer,
  review,
  error,
}: {
  pr: PullRequestDetail;
  row?: PullRequestRow;
  merge: PrMerge;
  stack: { items: PullRequestRow[]; position: number; base: string } | null;
  report: PrReview | null;
  sourceComputer?: string;
  review: ReviewForMe | null;
  error: string | null;
}) {
  const open = pr.state === "OPEN";
  const conflicts = conflictsRow(pr);
  return (
    <div data-pr-status-card className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-card bg-surface shadow-card">
        <ChecksRow pr={pr} row={row} />
        {stack && <StackRow stack={stack} number={pr.number} />}
        <ReviewsRow pr={pr} />
        {open && <AgentRow report={report} sourceComputer={sourceComputer} review={review} />}
        {open && (
          <CardRow
            data-pr-status-conflicts={conflicts.tone}
            icon={conflicts.tone === "fail" ? Alert02Icon : conflicts.tone === "running" ? DashedLineCircleIcon : CheckmarkCircle02Icon}
            tone={TONE[conflicts.tone]}
            title={conflicts.title}
          />
        )}
        {primaryAction(pr) && (
          <div className="px-3 pt-1 pb-3">
            <MergeButton pr={pr} merge={merge} />
          </div>
        )}
      </div>
      {error && (
        <p data-pr-write-error className="text-12 text-red-ink">
          {error}
        </p>
      )}
    </div>
  );
}
