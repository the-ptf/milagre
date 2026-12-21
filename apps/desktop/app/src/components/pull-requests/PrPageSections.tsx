import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { IconSvgElement } from "@hugeicons/react";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  ArrowUpDownIcon,
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  CircleIcon,
  Comment01Icon,
  GitCommitIcon,
  GitPullRequestIcon,
  Message01Icon,
  SparklesIcon,
} from "@hugeicons/core-free-icons";
import {
  ACTIVITY_FILTERS,
  openThreads,
  pullRequestActivity,
  type ActivityFilter,
  type AgentReviewEntry,
  type PullRequestActivity,
  type PullRequestDetail,
} from "@milagre/shared/pull-request-review";
import { age } from "../../lib/pull-request-view";
import { Markdown, type MarkdownImageLoader } from "../markdown/Markdown";
import { Avatar } from "../changes/pr/Properties";
import { Counts } from "../changes/DiffIndicators";
import { FileKindIcon } from "../PromptChip";
import { Icon } from "../primitives/Icon";
import { MenuRow, Popover } from "../primitives/Popover";
import { SpinnerRing } from "../primitives/SpinnerRing";

const FILES_SHOWN = 12;
const COMMITS_SHOWN = 5;
const ago = (iso: string) => {
  const text = age(iso);
  return text === "now" ? "just now" : text ? `${text} ago` : "";
};

function SectionHeading({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-baseline gap-2">
      <h3 className="min-w-0 flex-1 text-15 font-semibold text-ink">{title}</h3>
      {children}
    </div>
  );
}

/** The PR's description, folded under a fade until Show more. */
export function Description({ text, loadImage }: { text: string; loadImage?: MarkdownImageLoader }) {
  const body = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    const measure = () => setLong(element.scrollHeight > 240);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const folded = long && !open;
  return (
    <section data-pr-description className="flex flex-col gap-2">
      <SectionHeading title="Description" />
      <div className={`relative ${folded ? "max-h-48 overflow-hidden" : ""}`}>
        <div ref={body} className="text-13 text-ink-2">
          {text ? <Markdown text={text} html loadImage={loadImage} /> : <p className="text-ink-3">No description.</p>}
        </div>
        {folded && <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-linear-to-t from-surface to-transparent" />}
      </div>
      {long && (
        <button
          type="button"
          data-pr-description-toggle
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="self-start text-12 font-semibold text-accent-ink transition-colors hover:text-ink"
        >
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </section>
  );
}

/** Changed files in a card: a type badge, the name over its folder and the line counts; a row opens the file. */
export function ChangedFiles({ pr, onOpenFile }: { pr: PullRequestDetail; onOpenFile: (path: string) => void }) {
  const [all, setAll] = useState(false);
  const threads = useMemo(() => {
    const counts = new Map<string, number>();
    for (const thread of openThreads(pr)) counts.set(thread.path, (counts.get(thread.path) ?? 0) + 1);
    return counts;
  }, [pr]);
  const files = all ? pr.files : pr.files.slice(0, FILES_SHOWN);
  const count = pr.changedFiles || pr.files.length;
  return (
    <section data-pr-files className="flex flex-col gap-2">
      <SectionHeading title="Changed files">
        <Counts added={pr.additions} removed={pr.deletions} />
      </SectionHeading>
      <p className="text-12 text-ink-3">
        {count.toLocaleString()} {count === 1 ? "file" : "files"}
      </p>
      {files.length > 0 && (
        <div className="overflow-hidden rounded-card bg-surface shadow-card">
          {files.map((file) => {
            const slash = file.path.lastIndexOf("/");
            const folder = slash > 0 ? file.path.slice(0, slash) : "";
            const name = file.path.slice(slash + 1);
            const open = threads.get(file.path);
            return (
              <button
                key={file.path}
                type="button"
                data-pr-file={file.path}
                onClick={() => onOpenFile(file.path)}
                className="flex h-12 w-full items-center gap-3 border-t border-line px-4 text-left transition-colors first:border-t-0 hover:bg-hover"
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-control bg-field text-15">
                  <FileKindIcon path={file.path} />
                </span>
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-13 font-medium text-ink">{name}</span>
                  {folder && (
                    <span className="truncate font-mono text-11 text-ink-3" dir="rtl">
                      <bdi>{folder}</bdi>
                    </span>
                  )}
                </span>
                {open ? (
                  <span aria-label={`${open} open threads`} className="flex shrink-0 items-center gap-0.5 text-11 text-orange-ink tabular-nums">
                    <Icon icon={Comment01Icon} size={12} />
                    {open}
                  </span>
                ) : null}
                <Counts added={file.additions} removed={file.deletions} />
                <Icon icon={ArrowRight01Icon} size={14} className="shrink-0 text-ink-4" />
              </button>
            );
          })}
        </div>
      )}
      {pr.files.length > FILES_SHOWN && (
        <button
          type="button"
          onClick={() => setAll((value) => !value)}
          className="self-start text-12 font-semibold text-accent-ink transition-colors hover:text-ink"
        >
          {all ? "Show fewer" : `Show all ${pr.files.length.toLocaleString()} files`}
        </button>
      )}
    </section>
  );
}

const VERB = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "requested changes",
  COMMENTED: "reviewed",
  DISMISSED: "had a review dismissed",
  REQUESTED: "was asked to review",
} as const;
const CHECKS: Record<string, { icon: IconSvgElement | null; className: string }> = {
  pass: { icon: CheckmarkCircle02Icon, className: "text-green" },
  fail: { icon: CancelCircleIcon, className: "text-red" },
  running: { icon: null, className: "text-orange" },
  none: { icon: CircleIcon, className: "text-ink-3" },
};

function Node({ icon, className }: { icon: IconSvgElement | null; className: string }) {
  return (
    <span className={`flex size-7 shrink-0 items-center justify-center rounded-full bg-surface shadow-btn ${className}`}>
      {icon ? <Icon icon={icon} size={14} /> : <SpinnerRing size={14} color="currentColor" />}
    </span>
  );
}

function Headline({ who, what, at }: { who?: string; what: string; at?: string | null }) {
  return (
    <p className="flex min-h-7 items-center text-12 text-ink-2">
      <span className="min-w-0">
        {who && <span className="font-semibold text-ink">{who} </span>}
        {what}
        {at && <span className="text-ink-3"> · {ago(at)}</span>}
      </span>
    </p>
  );
}

function Bubble({ children }: { children: React.ReactNode }) {
  return <div className="rounded-card bg-inset p-3 text-12 text-ink shadow-btn">{children}</div>;
}

function Commits({ commits }: { commits: PullRequestDetail["commits"] }) {
  const [all, setAll] = useState(false);
  const shown = all ? commits : commits.slice(-COMMITS_SHOWN);
  return (
    <div className="flex flex-col gap-1">
      {shown.map((commit) => (
        <span key={commit.oid} className="flex items-center gap-2 text-12">
          <span className="min-w-0 flex-1 truncate text-ink">{commit.headline}</span>
          <span className="shrink-0 font-mono text-11 text-ink-3">{commit.oid.slice(0, 7)}</span>
        </span>
      ))}
      {commits.length > COMMITS_SHOWN && (
        <button type="button" onClick={() => setAll((value) => !value)} className="self-start text-12 font-semibold text-accent-ink hover:text-ink">
          {all ? "Show fewer" : `Show all ${commits.length} commits`}
        </button>
      )}
    </div>
  );
}

type EntryContext = { agentName: string; loadImage?: MarkdownImageLoader; onOpenFile: (path: string) => void };

function entryOf(item: PullRequestActivity, context: EntryContext): { node: React.ReactNode; body: React.ReactNode } {
  switch (item.kind) {
    case "opened":
      return { node: <Node icon={GitPullRequestIcon} className="text-green" />, body: <Headline who={item.author} what="opened this PR" at={item.at} /> };
    case "commits":
      return {
        node: <Node icon={GitCommitIcon} className="text-ink-2" />,
        body: (
          <>
            <Headline what={`${item.commits.length} ${item.commits.length === 1 ? "commit" : "commits"}`} />
            <Commits commits={item.commits} />
          </>
        ),
      };
    case "comment":
      return {
        node: <Avatar login={item.comment.author} size={28} />,
        body: (
          <>
            <Headline who={item.comment.author} what="commented" at={item.at} />
            <Bubble>
              <Markdown text={item.comment.body} html loadImage={context.loadImage} />
            </Bubble>
          </>
        ),
      };
    case "thread":
      return {
        node: <Node icon={Message01Icon} className="text-ink-2" />,
        body: (
          <>
            <Headline
              who={item.thread.comments[0]?.author}
              what={item.thread.resolved ? "commented on a line, resolved" : "commented on a line"}
              at={item.at}
            />
            <Bubble>
              <button
                type="button"
                data-pr-thread-path={item.thread.path}
                onClick={() => context.onOpenFile(item.thread.path)}
                className="mb-2 block max-w-full truncate text-left font-mono text-11 text-ink-3 transition-colors hover:text-ink"
                dir="rtl"
              >
                <bdi>
                  {item.thread.path}
                  {item.thread.line ? `:${item.thread.line}` : ""}
                </bdi>
              </button>
              {item.thread.comments
                .filter((comment) => !comment.pending)
                .map((comment, index) => (
                  <div key={comment.id} className={index ? "mt-2 border-t border-line pt-2" : ""}>
                    {index > 0 && <p className="mb-1 font-semibold text-ink">{comment.author}</p>}
                    <Markdown text={comment.body} html loadImage={context.loadImage} />
                  </div>
                ))}
            </Bubble>
          </>
        ),
      };
    case "agent-review":
      return {
        node: <Node icon={SparklesIcon} className="text-orange" />,
        body: (
          <>
            <Headline who={context.agentName} what="reviewed this PR" at={item.at} />
            <Bubble>
              {item.review.summary && <p className="mb-1 text-ink-2">{item.review.summary}</p>}
              <p className="text-ink-3">
                {item.review.open ? `${item.review.open} open ${item.review.open === 1 ? "finding" : "findings"}` : "No open findings"}
              </p>
            </Bubble>
          </>
        ),
      };
    case "review":
      return {
        node: <Avatar login={item.reviewer.login} team={item.reviewer.team} size={28} />,
        body: <Headline who={item.reviewer.login} what={`${VERB[item.reviewer.state]}${item.reviewer.stale ? " before the last push" : ""}`} />,
      };
    case "checks": {
      const look = CHECKS[item.row.tone] ?? CHECKS.none!;
      return {
        node: <Node icon={look.icon} className={look.className} />,
        body: <Headline what={`${item.row.title} on the latest commit · ${item.row.trailing}`} />,
      };
    }
  }
}

/** The Activity tab: what happened on the PR as a timeline, filtered by kind, newest or oldest first. */
export function Activity({ pr, agentReview, ...context }: EntryContext & { pr: PullRequestDetail; agentReview: AgentReviewEntry | null }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const [newest, setNewest] = useState(true);
  const items = pullRequestActivity(pr, { filter, newest, agentReview });
  const label = ACTIVITY_FILTERS.find((entry) => entry.value === filter)?.label ?? "All activity";
  return (
    <section data-pr-activity className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <button
          ref={trigger}
          type="button"
          data-pr-activity-filter={filter}
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => setMenu((shown) => !shown)}
          className="flex h-7 items-center gap-1 rounded-control px-1 text-13 font-semibold text-ink transition-colors hover:bg-hover"
        >
          {label}
          <Icon icon={ArrowDown01Icon} size={12} className="text-ink-3" />
        </button>
        <button
          type="button"
          data-pr-activity-sort={newest ? "newest" : "oldest"}
          onClick={() => setNewest((value) => !value)}
          className="flex h-7 items-center gap-1.5 rounded-control px-1 text-12 text-ink-3 transition-colors hover:bg-hover hover:text-ink"
        >
          <Icon icon={ArrowUpDownIcon} size={12} />
          {newest ? "Newest" : "Oldest"}
        </button>
      </div>
      {menu && (
        <Popover anchor={trigger} align="start" width={200} label="Show" onClose={() => setMenu(false)}>
          {ACTIVITY_FILTERS.map((entry) => (
            <MenuRow
              key={entry.value}
              role="menuitemradio"
              checked={entry.value === filter}
              title={entry.label}
              onClick={() => {
                setMenu(false);
                setFilter(entry.value);
              }}
            />
          ))}
        </Popover>
      )}
      {items.length ? (
        <ol className="flex flex-col">
          {items.map((item, index) => {
            const { node, body } = entryOf(item, context);
            const last = index === items.length - 1;
            return (
              <li key={item.key} data-pr-activity-item={item.kind} className="flex gap-3">
                <span className="flex w-7 shrink-0 flex-col items-center">
                  {node}
                  {!last && <span aria-hidden className="w-0.5 flex-1 bg-line" />}
                </span>
                <div className={`flex min-w-0 flex-1 flex-col gap-2 ${last ? "" : "pb-4"}`}>{body}</div>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-12 text-ink-3">Nothing here yet.</p>
      )}
    </section>
  );
}
