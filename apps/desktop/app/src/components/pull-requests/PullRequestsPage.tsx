import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { GitMergeIcon, GitPullRequestIcon, RefreshIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { LOCAL_COMPUTER } from "@milagre/shared/chat-scopes";
import { ipcErrorMessage } from "@milagre/shared/result";
import {
  PULL_REQUEST_FILTER_DEFAULTS,
  PULL_REQUEST_SORT_DEFAULT,
  filterPullRequests,
  pullRequestChips,
  pullRequestFilterValues,
  pullRequestFiltersChanged,
  pullRequestParents,
  pullRequestStackLinks,
  sortPullRequests,
  type PullRequestFilters,
  type PullRequestRow,
  type PullRequestSort,
} from "@milagre/shared/pull-request-list";
import { isDimmed, useComputers } from "../../lib/computers";
import { isModalOpen } from "../../lib/modal";
import { flyToOrchestrator, sendOrchestratorTask } from "../../lib/orchestrator-store";
import { bridgeFor } from "../../lib/computer-bridge";
import {
  loadMorePullRequests,
  readPullRequestPrefs,
  refreshPullRequests,
  savePullRequestPrefs,
  setPullRequestListState,
  usePullRequests,
  type PullRequestPrefs,
} from "../../lib/pull-requests";
import { useReviewAgent, usePrReviewCounts } from "../../lib/review-agent";
import { reviewPrompt, reviewingUrls } from "../../lib/review-for-me";
import { undoHistory } from "../../lib/undo-history";
import { useOrchestratorBoard } from "../../lib/use-orchestrator-board";
import { prefetchPullRequest } from "../changes/usePullRequest";
import { useRefreshSpin } from "../changes/useRefreshSpin";
import { Button, IconButton } from "../primitives/Button";
import { EmptyState } from "../primitives/EmptyState";
import { Icon } from "../primitives/Icon";
import { InlineError } from "../primitives/InlineError";
import { ScrollArea } from "../primitives/ScrollArea";
import { ShortcutKeys } from "../primitives/ShortcutKeys";
import { FilterChips, type FilterChip } from "./FilterChips";
import { PullRequestItem, PullRequestItemSkeleton } from "./PullRequestItem";
import { PullRequestPane, type ReviewForMe } from "./PullRequestPane";

const NOTE_HEIGHT = 40;
const DIVIDER = "ml-[46px] h-px bg-line";

export type OpenPullRequestChat = (computerId: string, projectPath: string, sessionId: number) => void;

function startPrefs(): PullRequestPrefs {
  const prefs = readPullRequestPrefs();
  setPullRequestListState(prefs.filters.state);
  return prefs;
}

function noteFrom(from: HTMLElement): DOMRect {
  const box = (from.closest("[data-pr-row], [data-pr-review-agent]") ?? from).getBoundingClientRect();
  return new DOMRect(box.left, box.top + (box.height - NOTE_HEIGHT) / 2, Math.min(320, box.width), NOTE_HEIGHT);
}

function useReviewForMe(urls: readonly string[], report: boolean) {
  const { orchestrator, cards } = useOrchestratorBoard();
  const [sending, setSending] = useState<ReadonlySet<string>>(new Set());
  const running = useMemo(() => reviewingUrls(cards, urls), [cards, urls]);
  const { enabled, mascotColor, name } = orchestrator.settings;
  const review = (row: PullRequestRow): ReviewForMe => ({
    name,
    color: mascotColor,
    busyLabel: `${name} reviewing`,
    reviewing: sending.has(row.url) || running.has(row.url),
    onReview: (from) => {
      const note = noteFrom(from);
      setSending((current) => new Set(current).add(row.url));
      sendOrchestratorTask(reviewPrompt(row, { report }))
        .then(
          (task) => {
            if (task && "id" in task) flyToOrchestrator({ id: task.id, text: `#${row.number} ${row.title}`, from: note });
          },
          (failure: unknown) => undoHistory.notify(`Couldn't send the review to ${name}: ${ipcErrorMessage(failure)}`),
        )
        .finally(() =>
          setSending((current) => {
            const next = new Set(current);
            next.delete(row.url);
            return next;
          }),
        );
    },
  });
  return { enabled, review };
}

function LoadingRows() {
  return (
    <div data-pr-loading className="mt-2">
      {["first", "second", "third"].map((slot, index) => (
        <Fragment key={slot}>
          {index > 0 && <div className={DIVIDER} />}
          <PullRequestItemSkeleton />
        </Fragment>
      ))}
    </div>
  );
}

function prefetch(row: PullRequestRow) {
  const project = row.projects[0];
  if (project) prefetchPullRequest({ cwd: project.cwd, number: row.number, bridge: bridgeFor(project.computerId ?? row.computerId) });
}

/** Asks for older PRs when the end of the list scrolls into view, and again when a read of the list settles with it still in view. */
function MoreRows({ loading, settled }: { loading: boolean; settled: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const target = end.current;
    if (!target || !settled) return;
    const seen = new IntersectionObserver((entries) => entries.some((entry) => entry.isIntersecting) && loadMorePullRequests(), { rootMargin: "400px" });
    seen.observe(target);
    return () => seen.disconnect();
  }, [settled]);
  return (
    <div ref={end} data-pr-more className="min-h-12">
      {loading && <LoadingRows />}
    </div>
  );
}

/** Every PR in the repositories of the Projects on this computer and the paired ones, as one list under filter chips. */
export function PullRequestsPage({ onOpenChat }: { onOpenChat: OpenPullRequestChat }) {
  const data = usePullRequests();
  const { thisMac, computers } = useComputers();
  const [prefs, setPrefs] = useState(startPrefs);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const spin = useRefreshSpin(() => refreshPullRequests({ force: true }), data.reading);
  const urls = useMemo(() => data.rows.map((row) => row.url), [data.rows]);
  const { enabled } = useReviewAgent();
  const counts = usePrReviewCounts(
    computers.filter((c) => !isDimmed(c)).map((c) => c.id),
    enabled,
  );
  const orchestrator = useReviewForMe(urls, enabled);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => setPullRequestListState(prefs.filters.state), [prefs.filters.state]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "f" || isModalOpen())
        return;
      event.preventDefault();
      search.current?.focus();
      search.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const update = (patch: Partial<PullRequestPrefs>) =>
    setPrefs((current) => {
      const next = { ...current, ...patch };
      savePullRequestPrefs(next);
      return next;
    });

  const computerChoices = computers.length > 0 ? [LOCAL_COMPUTER, ...computers.map((computer) => computer.id)] : [];
  const picked = computerChoices.includes(prefs.computer) ? prefs.computer : "all";
  const computerName = (id: string) => (id === LOCAL_COMPUTER ? thisMac : (computers.find((computer) => computer.id === id)?.name ?? "Computer"));
  const rows = useMemo(() => (picked === "all" ? data.rows : data.rows.filter((row) => row.computerIds.includes(picked))), [data.rows, picked]);
  const values = useMemo(() => pullRequestFilterValues(rows), [rows]);
  const shown = useMemo(() => sortPullRequests(filterPullRequests(rows, prefs.filters, query), prefs.sort), [rows, prefs, query]);
  const parents = useMemo(() => pullRequestParents(data.rows), [data.rows]);
  const links = useMemo(() => pullRequestStackLinks(shown, parents), [shown, parents]);
  const open = selected ? data.rows.find((row) => row.url === selected) : undefined;

  const rowComputer = (row: PullRequestRow) => {
    if (row.computerId === LOCAL_COMPUTER && !row.offline) return null;
    return { name: computerName(row.computerId), offline: row.offline };
  };
  const empty = !data.loading && data.rows.length === 0;
  const state = prefs.filters.state;
  const computerChip: FilterChip[] =
    computerChoices.length > 0
      ? [
          {
            id: "computer",
            title: "Computer",
            value: picked === "all" ? "All computers" : computerName(picked),
            changed: picked !== "all",
            options: [
              { value: "all", label: "All computers", checked: picked === "all" },
              ...computerChoices.map((id) => {
                const view = computers.find((computer) => computer.id === id);
                const note = id === LOCAL_COMPUTER ? "This computer" : view && isDimmed(view) ? "Offline" : "";
                return { value: id, label: note ? `${computerName(id)} (${note.toLowerCase()})` : computerName(id), checked: picked === id };
              }),
            ],
          },
        ]
      : [];
  const sharedChips = pullRequestChips(prefs.filters, prefs.sort, values);
  const chips: FilterChip[] = [...sharedChips.slice(0, -1), ...computerChip, ...sharedChips.slice(-1)];
  const changed = pullRequestFiltersChanged(prefs.filters, prefs.sort) || picked !== "all";
  const pick = (id: string, value: string | null) => {
    if (id === "sort") update({ sort: value as PullRequestSort });
    else if (id === "computer") update({ computer: value ?? "all" });
    else update({ filters: { ...prefs.filters, [id]: value } as PullRequestFilters });
  };

  return (
    <div data-pull-requests-page className="flex h-full min-h-0 flex-1 gap-3">
      <ScrollArea className="h-full min-w-0 flex-1">
        <div className="mx-auto w-full max-w-[1000px] px-6 pt-[var(--window-chrome-height)] pb-10">
          <div data-pr-toolbar className="flex items-center gap-3 pt-2">
            <h1 className="flex min-w-0 flex-1 items-baseline gap-2 text-22 font-semibold text-ink">
              Pull requests
              {!data.loading && <span className="text-15 font-normal text-ink-3 tabular-nums">{shown.length}</span>}
            </h1>
            <label className="flex h-8 w-64 shrink cursor-text items-center gap-2 rounded-full bg-surface pr-1.5 pl-3 text-ink-3 shadow-btn">
              <Icon icon={Search01Icon} size={16} className="shrink-0" />
              <input
                ref={search}
                data-pr-search
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || !query) return;
                  event.preventDefault();
                  setQuery("");
                }}
                placeholder="Search, or label:bug"
                aria-label="Search pull requests"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent text-13 text-ink outline-none placeholder:text-ink-3"
              />
              {!query && <ShortcutKeys shortcut="⌘F" compact />}
            </label>
            <IconButton
              size={32}
              variant="secondary"
              shape="pill"
              label="Refresh"
              data-pr-refresh
              onClick={() => !spin.busy && spin.refresh()}
              aria-disabled={spin.busy}
            >
              <span
                className={`flex ${spin.spinning ? "refresh-spin animate-spin" : ""}`}
                onAnimationIteration={spin.onAnimationIteration}
                onAnimationEnd={spin.onAnimationEnd}
              >
                <Icon icon={RefreshIcon} size={16} />
              </span>
            </IconButton>
          </div>
          <div className="mt-3">
            <FilterChips
              chips={chips}
              changed={changed}
              onPick={pick}
              onReset={() => update({ filters: { ...PULL_REQUEST_FILTER_DEFAULTS }, sort: PULL_REQUEST_SORT_DEFAULT, computer: "all" })}
            />
          </div>
          <InlineError data-pr-error className="mt-4 px-1">
            {data.errors[0]}
          </InlineError>
          {data.loading && <LoadingRows />}
          {empty && (
            <EmptyState
              data-pr-empty
              size="page"
              title={`No ${state === "all" ? "" : `${state} `}pull requests`}
              preview={{ icons: [GitPullRequestIcon, GitPullRequestIcon, GitPullRequestIcon], tone: "green" }}
              action={
                <Button variant="secondary" shape="pill" onClick={() => update({ filters: { ...prefs.filters, state: state === "open" ? "merged" : "open" } })}>
                  <Icon icon={state === "open" ? GitMergeIcon : GitPullRequestIcon} size={16} />
                  {state === "open" ? "Show merged" : "Show open"}
                </Button>
              }
            />
          )}
          {!empty && !data.loading && shown.length === 0 && (
            <p data-pr-none className="mt-5 px-4 text-13 text-ink-3">
              No pull requests match.
            </p>
          )}
          {shown.length > 0 && (
            <div data-pr-list className="mt-2">
              {shown.map((row, index) => (
                <Fragment key={row.url}>
                  {index > 0 && <div className={DIVIDER} />}
                  <PullRequestItem
                    row={row}
                    findings={row.state === "OPEN" ? counts?.get(row.url) : undefined}
                    selected={row.url === selected}
                    narrow={Boolean(open)}
                    computer={picked === "all" ? rowComputer(row) : null}
                    stackedOn={parents.get(row.url)?.number}
                    link={{ up: Boolean(links[index - 1]), down: Boolean(links[index]) }}
                    now={now}
                    onSelect={() => setSelected(row.url)}
                    onIntent={() => prefetch(row)}
                    onOpenChat={(chat) => onOpenChat(chat.computerId, chat.projectPath, chat.chatId)}
                  />
                </Fragment>
              ))}
            </div>
          )}
          {data.hasMore && !data.loading && <MoreRows key={`${data.rows.length}:${data.pagesRead}`} loading={data.loadingMore} settled={!data.reading} />}
        </div>
      </ScrollArea>
      {open && (
        <div className="flex min-h-0 shrink-0 pt-[var(--window-chrome-height)]">
          <PullRequestPane
            key={open.url}
            row={open}
            sourceComputer={open.state === "OPEN" ? counts?.get(open.url)?.source : undefined}
            rows={data.rows}
            review={orchestrator.enabled ? orchestrator.review(open) : null}
            onClose={() => setSelected(null)}
            onOpenChat={(chat) => onOpenChat(chat.computerId, chat.projectPath, chat.chatId)}
          />
        </div>
      )}
    </div>
  );
}
