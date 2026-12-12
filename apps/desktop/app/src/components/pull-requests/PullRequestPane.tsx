import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown01Icon,
  BubbleChatIcon,
  Cancel01Icon,
  Copy01Icon,
  LinkSquare02Icon,
  MoreHorizontalIcon,
  RefreshIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import { reviewCounts, type PrReview } from "@milagre/shared/pr-review";
import { pullRequestStack, type PullRequestRow } from "@milagre/shared/pull-request-list";
import type { PullRequestDetail } from "@milagre/shared/pull-request-review";
import { bridgeFor } from "../../lib/computer-bridge";
import { requestDraftChat } from "../../lib/draft-chat-request";
import { isModalOpen } from "../../lib/modal";
import { age } from "../../lib/pull-request-view";
import { prImageLoader } from "../../lib/pr-images";
import { usePrReview } from "../../lib/review-agent";
import { undoHistory } from "../../lib/undo-history";
import { usePanelWidth } from "../agents/panel-width";
import { Avatar, LabelsRow, ReviewersRow, type PrSource } from "../changes/pr/Properties";
import { Counts } from "../changes/DiffIndicators";
import { usePullRequest, type PullRequestReview } from "../changes/usePullRequest";
import { useRefreshSpin } from "../changes/useRefreshSpin";
import { IconButton } from "../primitives/Button";
import { Icon } from "../primitives/Icon";
import { MenuRow, Popover } from "../primitives/Popover";
import { ScrollArea } from "../primitives/ScrollArea";
import { ShortcutKeys } from "../primitives/ShortcutKeys";
import { stateGlyph } from "./PrStateMark";
import { PrStatusCard, usePrMerge, type PrMerge } from "./PrStatusCard";
import { Activity, ChangedFiles, Description } from "./PrPageSections";

export type ReviewForMe = { name: string; color: string; reviewing: boolean; busyLabel: string; onReview: (from: HTMLElement) => void };
type Chat = PullRequestRow["chats"][number];

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

function StateLine({ pr, merge }: { pr: PullRequestDetail; merge: PrMerge }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const glyph = stateGlyph(pr);
  const open = pr.state === "OPEN";
  return (
    <div data-pr-state-line={glyph.label} className="flex items-center gap-2 text-12">
      <button
        ref={trigger}
        type="button"
        data-pr-state-menu
        disabled={!open || merge.busy}
        aria-haspopup={open ? "menu" : undefined}
        aria-expanded={menu}
        onClick={() => setMenu((shown) => !shown)}
        className="-ml-1 flex h-7 items-center gap-1 rounded-control px-1 text-13 font-semibold transition-colors enabled:hover:bg-hover"
      >
        <Icon icon={glyph.icon} size={16} className={glyph.className} />
        <span className="text-ink">{glyph.label}</span>
        {open && <Icon icon={ArrowDown01Icon} size={12} className="text-ink-3" />}
      </button>
      <Counts added={pr.additions} removed={pr.deletions} />
      <span className="text-ink-3">
        · {pr.changedFiles.toLocaleString()} {pr.changedFiles === 1 ? "file" : "files"}
      </span>
      {menu && (
        <Popover anchor={trigger} align="start" width={200} label="State" onClose={() => setMenu(false)}>
          <MenuRow
            title={pr.isDraft ? "Ready for review" : "Convert to draft"}
            onClick={() => {
              setMenu(false);
              merge.draft(!pr.isDraft);
            }}
          />
        </Popover>
      )}
    </div>
  );
}

function PageTabs({ tab, onTab }: { tab: "overview" | "activity"; onTab: (tab: "overview" | "activity") => void }) {
  return (
    <div role="tablist" aria-label="Pull request view" className="flex gap-4 border-b border-line">
      {(["overview", "activity"] as const).map((value) => (
        <button
          key={value}
          type="button"
          role="tab"
          aria-selected={tab === value}
          data-pr-tab={value}
          onClick={() => onTab(value)}
          className={`-mb-px h-9 border-b-2 text-13 font-medium transition-colors ${tab === value ? "border-ink text-ink" : "border-transparent text-ink-3 hover:text-ink"}`}
        >
          {value === "overview" ? "Overview" : "Activity"}
        </button>
      ))}
    </div>
  );
}

function PageBody({
  pr,
  row,
  rows,
  detail,
  source,
  report,
  sourceComputer,
  review,
}: {
  pr: PullRequestDetail;
  row: PullRequestRow;
  rows: readonly PullRequestRow[];
  detail: PullRequestReview;
  source?: PrSource;
  report: PrReview | null;
  sourceComputer?: string;
  review: ReviewForMe | null;
}) {
  const [tab, setTab] = useState<"overview" | "activity">("overview");
  const merge = usePrMerge(pr, detail);
  const loadImage = useMemo(() => (source ? prImageLoader(source.bridge, source.cwd) : undefined), [source]);
  const stack = pullRequestStack(rows, pr.url);
  const openFile = () => window.open(`${pr.url}/files`, "_blank", "noopener,noreferrer");
  const updated = age(pr.updatedAt);
  return (
    <div className="flex flex-col gap-4 px-5 pt-4 pb-24">
      <StateLine pr={pr} merge={merge} />
      <h2 className="text-22 font-semibold text-ink" style={{ textWrap: "pretty" }}>
        {pr.title}
      </h2>
      <div className="flex min-w-0 items-center gap-2 text-12">
        <Avatar login={pr.author} />
        <span className="min-w-0 flex-1 truncate font-semibold text-ink">{pr.author}</span>
        {updated && <span className="shrink-0 text-ink-3">Updated {updated === "now" ? "just now" : `${updated} ago`}</span>}
      </div>
      <p className="-mt-2 truncate font-mono text-12 text-ink-3" title={`${pr.baseRefName} ← ${pr.headRefName}`}>
        {pr.baseRefName} ← {pr.headRefName}
      </p>
      <PageTabs tab={tab} onTab={setTab} />
      {tab === "activity" ? (
        <Activity
          pr={pr}
          agentName={review?.name || "Angelo"}
          agentReview={report ? { reviewedAt: report.reviewedAt, summary: report.summary, open: reviewCounts(report).open } : null}
          loadImage={loadImage}
          onOpenFile={openFile}
        />
      ) : (
        <>
          <PrStatusCard
            pr={pr}
            row={row}
            merge={merge}
            stack={stack}
            report={report}
            sourceComputer={sourceComputer}
            review={review}
            error={detail.writeError}
          />
          <div className="flex flex-col">
            <ReviewersRow pr={pr} review={detail} source={source} />
            <LabelsRow pr={pr} review={detail} source={source} />
          </div>
          <Description text={pr.body.trim()} loadImage={loadImage} />
          <ChangedFiles pr={pr} onOpenFile={openFile} />
        </>
      )}
    </div>
  );
}

function WorkBar({
  pr,
  chats,
  report,
  sourceComputer,
  onOpenChat,
}: {
  pr: PullRequestDetail | null;
  chats: Chat[];
  report: PrReview | null;
  sourceComputer?: string;
  onOpenChat: (chat: Chat) => void;
}) {
  const chatsButton = useRef<HTMLButtonElement>(null);
  const workButton = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<"chats" | "work" | null>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key !== "Enter" || event.defaultPrevented || typing(event.target) || isModalOpen()) return;
      event.preventDefault();
      setMenu("work");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (!pr) return null;
  const findings = report && sourceComputer ? report.findings.filter((finding) => finding.status === "open") : [];
  const fix = async () => {
    try {
      for (const finding of findings) await bridgeFor(sourceComputer!).fixPrReviewFinding({ url: report!.url, id: finding.id });
    } catch (failure) {
      undoHistory.notify(failure instanceof Error ? failure.message : "Couldn't send the findings to a Chat.");
    }
  };
  const close = () => setMenu(null);
  return (
    <div data-pr-work-bar className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center gap-2">
      {chats.length > 0 && (
        <button
          ref={chatsButton}
          type="button"
          data-pr-work-chats={chats.length}
          aria-haspopup="menu"
          aria-expanded={menu === "chats"}
          onClick={() => setMenu((shown) => (shown === "chats" ? null : "chats"))}
          className="pointer-events-auto flex h-9 items-center gap-1.5 rounded-full bg-surface px-3.5 text-13 font-medium text-ink shadow-raised transition-[background-color,scale] hover:bg-hover active:scale-press"
        >
          <Icon icon={BubbleChatIcon} size={16} className="text-ink-2" />
          {chats.length} {chats.length === 1 ? "Chat" : "Chats"}
        </button>
      )}
      <button
        ref={workButton}
        type="button"
        data-pr-work-on
        aria-haspopup="menu"
        aria-expanded={menu === "work"}
        onClick={() => setMenu((shown) => (shown === "work" ? null : "work"))}
        className="pointer-events-auto flex h-9 items-center gap-2 rounded-full bg-ink pr-2 pl-3.5 text-13 font-semibold text-on-ink shadow-raised transition-[background-color,scale] hover:bg-ink/90 active:scale-press"
      >
        <Icon icon={Wrench01Icon} size={16} />
        Work on PR
        <ShortcutKeys shortcut="⌘↵" plain className="text-on-ink/70" />
      </button>
      {menu === "chats" && (
        <Popover anchor={chatsButton} align="center" width={260} label="Chats on this PR" onClose={close}>
          {chats.map((chat) => (
            <MenuRow
              key={`${chat.computerId}|${chat.projectPath}|${chat.chatId}`}
              icon={BubbleChatIcon}
              title={chat.title || "Chat"}
              onClick={() => {
                close();
                onOpenChat(chat);
              }}
            />
          ))}
        </Popover>
      )}
      {menu === "work" && (
        <Popover anchor={workButton} align="center" width={260} label="Work on PR" onClose={close}>
          {findings.length > 0 && (
            <MenuRow
              title="Fix in Chat"
              subtitle={`${findings.length} open ${findings.length === 1 ? "finding" : "findings"}`}
              onClick={() => {
                close();
                void fix();
              }}
            />
          )}
          <MenuRow
            title="Ask a Chat"
            subtitle="A new Chat with this PR in its composer"
            onClick={() => {
              close();
              requestDraftChat(`About PR #${pr.number} (${pr.url}): `);
            }}
          />
        </Popover>
      )}
    </div>
  );
}

/** The PR beside the list: its header, an Overview of where it stands and its Activity, and Work on PR at the bottom. */
export function PullRequestPane({
  row,
  rows,
  review,
  sourceComputer,
  onClose,
  onOpenChat,
}: {
  sourceComputer?: string;
  row: PullRequestRow;
  rows: readonly PullRequestRow[];
  review: ReviewForMe | null;
  onClose: () => void;
  onOpenChat: (chat: Chat) => void;
}) {
  const report = usePrReview(row.url, sourceComputer);
  const project = row.projects[0];
  const bridge = bridgeFor(project?.computerId ?? row.computerId);
  const detail = usePullRequest({ cwd: project?.cwd, number: row.number, active: true, bridge });
  const spin = useRefreshSpin(() => detail.refresh(), detail.state.status === "loading" || detail.busy !== null);
  const { width } = usePanelWidth("changes");
  const source = useMemo(() => (project ? { bridge: bridge.pr, cwd: project.cwd } : undefined), [bridge, project]);
  const moreButton = useRef<HTMLButtonElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isModalOpen() || document.documentElement.hasAttribute("data-popover-open")) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const shownReport = row.state === "OPEN" && sourceComputer ? report : null;
  return (
    <aside
      data-changes-panel
      data-changes-mode="pr"
      data-pr-page-panel={row.url}
      aria-label="Pull request"
      className="panel-grain relative flex min-h-0 shrink-0 flex-col overflow-hidden rounded-window bg-surface shadow-card"
      style={{ width, animation: "fade-in var(--duration-base) var(--ease-enter)" }}
    >
      <div className="flex shrink-0 items-center gap-1 border-b border-line py-2 pr-2 pl-4">
        <span className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="shrink-0 text-15 font-semibold text-ink tabular-nums">#{row.number}</span>
          <span className="truncate text-12 text-ink-3">{row.repo}</span>
        </span>
        <IconButton
          size={28}
          label="Open on GitHub"
          icon={LinkSquare02Icon}
          data-pr-open-github
          onClick={() => window.open(row.url, "_blank", "noopener,noreferrer")}
        />
        <IconButton
          size={28}
          label="Copy link"
          icon={Copy01Icon}
          data-pr-copy-link
          onClick={() =>
            void navigator.clipboard.writeText(row.url).then(
              () => undoHistory.notify("Copied the PR's link."),
              () => {},
            )
          }
        />
        <IconButton
          ref={moreButton}
          size={28}
          label="More"
          icon={MoreHorizontalIcon}
          data-pr-more
          aria-haspopup="menu"
          aria-expanded={more}
          onClick={() => setMore((shown) => !shown)}
        />
        <IconButton size={28} label="Close" icon={Cancel01Icon} data-pr-page-close onClick={onClose} />
        {more && (
          <Popover anchor={moreButton} align="end" width={220} label="More" onClose={() => setMore(false)}>
            <MenuRow
              icon={RefreshIcon}
              title={spin.spinning ? "Refreshing…" : "Refresh"}
              disabled={spin.busy}
              onClick={() => {
                setMore(false);
                spin.refresh();
              }}
            />
            {review && row.state === "OPEN" && !review.reviewing && (
              <MenuRow
                title="Review for me"
                subtitle={`Sends it to ${review.name}`}
                onClick={(event) => {
                  setMore(false);
                  review.onReview(event.currentTarget);
                }}
              />
            )}
          </Popover>
        )}
      </div>
      {!project ? (
        <p className="px-4 py-3 text-12 text-ink-3">None of your Projects is in {row.repo}.</p>
      ) : detail.pr ? (
        <ScrollArea data-pr-panel className="min-h-0 flex-1">
          <PageBody
            key={detail.pr.url}
            pr={detail.pr}
            row={row}
            rows={rows}
            detail={detail}
            source={source}
            report={shownReport}
            sourceComputer={sourceComputer}
            review={review}
          />
        </ScrollArea>
      ) : (
        <p data-pr-panel-notice className="px-4 py-3 text-12 text-ink-3">
          {detail.state.status === "error" ? detail.state.message : "Loading the PR…"}
        </p>
      )}
      <WorkBar pr={detail.pr} chats={row.chats} report={shownReport} sourceComputer={sourceComputer} onOpenChat={onOpenChat} />
    </aside>
  );
}
