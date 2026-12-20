export type PullRequestListState = "open" | "merged" | "closed" | "all";
export type PullRequestChecksState = "pass" | "fail" | "running" | "none";

/** Counts from the head commit's check rollup. `total` includes skipped and neutral checks. */
export type PullRequestChecks = {
  state: PullRequestChecksState;
  passed: number;
  failed: number;
  running: number;
  skipped: number;
  total: number;
};

export type PullRequestListLabel = { name: string; color: string };
/** A Project on the answering computer whose repository the PR is in. `cwd` is a folder `pr:*` commands accept. */
export type PullRequestListProject = { path: string; name: string; cwd: string };
/** A Chat on the answering computer that opened or pushed to the PR. */
export type PullRequestListChat = { projectPath: string; chatId: number; title: string };

/** One PR as one computer's `pull-requests:list` reads it. `repo` is the canonical `owner/name`. */
export type PullRequestListItem = {
  url: string;
  repo: string;
  number: number;
  title: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  isDraft: boolean;
  author: { login: string; avatarUrl: string | null } | null;
  headRefName: string;
  baseRefName: string;
  additions: number;
  deletions: number;
  createdAt: string;
  updatedAt: string;
  /** When it was merged (ISO); null while it isn't. */
  mergedAt?: string | null;
  /** The commit its branch pointed at when last read: for a merged PR, the work it took in. */
  headRefOid?: string;
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN" | null;
  reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  reviewRequested: boolean;
  authored: boolean;
  labels: PullRequestListLabel[];
  checks: PullRequestChecks;
  /** Sizes and check counts are still being read: `additions`, `deletions` and the counts in `checks` are 0 until then. */
  statsPending?: boolean;
  projects: PullRequestListProject[];
  chats: PullRequestListChat[];
};

/** A computer's answer. `errors` name repositories or reads that failed; the rest of the list still came back. */
export type PullRequestList = {
  viewer: string | null;
  fetchedAt: number;
  /** The requested start of a verified merged window, null on a failed read, absent on older hosts or ordinary lists. */
  coveredSince?: number | null;
  refreshFailed?: boolean;
  repos: string[];
  items: PullRequestListItem[];
  errors: string[];
  /** Merged, closed or all have older PRs than the ones read: ask with `more: true`. */
  hasMore?: boolean;
  /** Pages read so far for merged, closed or all; it grows only when a `more` read got further. */
  pages?: number;
};

/** One check on the PR's head commit, for the checks hover card. */
export type PullRequestListCheck = {
  name: string;
  workflow: string | null;
  state: "pass" | "fail" | "running" | "skipped" | "neutral";
  url: string | null;
  startedAt: string | null;
  completedAt: string | null;
};

/** A PR in the merged list across computers: Projects and Chats carry the computer they are on. */
export type PullRequestRow = Omit<PullRequestListItem, "projects" | "chats"> & {
  projects: (PullRequestListProject & { computerId: string })[];
  chats: (PullRequestListChat & { computerId: string })[];
  computerId: string;
  computerIds: string[];
  offline: boolean;
};

export type PullRequestSort = "updated" | "readiness" | "blocked" | "newest" | "oldest" | "largest" | "smallest";
export type PullRequestFilters = {
  state: PullRequestListState;
  involvement: "all" | "review" | "authored";
  author: string | null;
  label: string | null;
  draft: "all" | "hide" | "only";
  review: "all" | "required" | "approved" | "changes";
  checks: "all" | "passing" | "failing" | "running";
  chat: "any" | "chat" | "none";
  project: string | null;
};
export type PullRequestQuery = {
  words: string[];
  labels: string[];
  authors: string[];
  repos: string[];
  notLabels: string[];
  notAuthors: string[];
  notRepos: string[];
  draft: boolean | null;
};
type Choice<T extends string> = { id: T; label: string };

export const PULL_REQUEST_SORTS: Choice<PullRequestSort>[];
export const PULL_REQUEST_SORT_DEFAULT: PullRequestSort;
export const PULL_REQUEST_FILTER_DEFAULTS: Readonly<PullRequestFilters>;
export const PULL_REQUEST_FILTER_CHOICES: {
  state: Choice<PullRequestFilters["state"]>[];
  involvement: Choice<PullRequestFilters["involvement"]>[];
  draft: Choice<PullRequestFilters["draft"]>[];
  review: Choice<PullRequestFilters["review"]>[];
  checks: Choice<PullRequestFilters["checks"]>[];
  chat: Choice<PullRequestFilters["chat"]>[];
};

type Filterable = Pick<
  PullRequestListItem,
  | "url"
  | "repo"
  | "number"
  | "title"
  | "state"
  | "isDraft"
  | "author"
  | "headRefName"
  | "additions"
  | "deletions"
  | "createdAt"
  | "updatedAt"
  | "mergeable"
  | "reviewDecision"
  | "reviewRequested"
  | "authored"
  | "labels"
  | "checks"
> & { projects: { path: string; name: string }[]; chats: unknown[] };

export function parsePullRequestQuery(text: unknown): PullRequestQuery;
export function filterPullRequests<T extends Filterable>(items: readonly T[], filters?: PullRequestFilters, text?: string): T[];
export function activePullRequestFilters(filters: PullRequestFilters): number;
export function sortPullRequests<T extends Filterable>(items: readonly T[], sort?: PullRequestSort): T[];
export function pullRequestReady(item: Pick<PullRequestListItem, "isDraft" | "mergeable" | "checks" | "reviewDecision">): boolean;
export function pullRequestChecksLabel(checks: PullRequestChecks): string;
export function pullRequestChecksSummary(checks: PullRequestChecks): string;
export function pullRequestReviewBadge(item: Pick<PullRequestListItem, "state" | "isDraft" | "reviewDecision">): {
  label: string;
  tone: "green" | "red" | "orange" | "purple" | "neutral";
};
export function pullRequestFilterValues(items: readonly Filterable[]): {
  authors: string[];
  labels: string[];
  projects: { path: string; name: string }[];
};
export function mergePullRequestLists(lists: readonly { computerId: string; list: PullRequestList | null | undefined; offline?: boolean }[]): PullRequestRow[];

export type PullRequestFilterValues = ReturnType<typeof pullRequestFilterValues>;
export type PullRequestChipOption = { value: string | null; label: string; checked: boolean };
export type PullRequestFilterChip = {
  id: keyof PullRequestFilters | "sort" | "more";
  title: string;
  /** What the chip reads: the choice in use, or the filter's name when it is open (Author, Label) and always for Sort. */
  value: string;
  /** Off its default: the chip fills with ink. */
  changed: boolean;
  options: PullRequestChipOption[];
  /** More's filters, each a chip of its own inside the menu. */
  groups?: PullRequestFilterChip[];
};
export function pullRequestFiltersChanged(filters: PullRequestFilters, sort: PullRequestSort): boolean;
export function pullRequestChips(filters: PullRequestFilters, sort: PullRequestSort, values: PullRequestFilterValues): PullRequestFilterChip[];

export type PullRequestBadge = "conflict" | "failed" | "changes" | "running" | "ready";
export const PULL_REQUEST_BADGES: Record<PullRequestBadge, string>;
export function pullRequestBadge(item: Pick<PullRequestListItem, "state" | "mergeable" | "checks" | "reviewDecision">): PullRequestBadge | null;
export function pullRequestBadgeShows(badge: PullRequestBadge | null): { conflict: boolean; checks: boolean; review: boolean };

type Stackable = Pick<PullRequestListItem, "url" | "repo" | "state" | "headRefName" | "baseRefName" | "updatedAt">;
export function pullRequestParents<T extends Stackable>(items: readonly T[]): Map<string, T>;
export function pullRequestStackLinks<T extends Stackable>(items: readonly T[], parents?: Map<string, T>): boolean[];
export function pullRequestStack<T extends Stackable>(items: readonly T[], url: string): { items: T[]; position: number; base: string } | null;
