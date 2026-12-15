export const PULL_REQUEST_SORTS = [
  { id: "updated", label: "Recently updated" },
  { id: "readiness", label: "Ready to merge first" },
  { id: "largest", label: "Largest first" },
  { id: "smallest", label: "Smallest first" },
  { id: "blocked", label: "Blocked on me" },
  { id: "newest", label: "Newest" },
  { id: "oldest", label: "Oldest" },
];

export const PULL_REQUEST_SORT_DEFAULT = "updated";

export const PULL_REQUEST_FILTER_DEFAULTS = Object.freeze({
  state: "open",
  involvement: "all",
  author: null,
  label: null,
  draft: "all",
  review: "all",
  checks: "all",
  chat: "any",
  project: null,
});

export const PULL_REQUEST_FILTER_CHOICES = {
  state: [
    { id: "open", label: "Open" },
    { id: "merged", label: "Merged" },
    { id: "closed", label: "Closed" },
    { id: "all", label: "All states" },
  ],
  involvement: [
    { id: "all", label: "All PRs" },
    { id: "review", label: "Review requested" },
    { id: "authored", label: "Mine" },
  ],
  draft: [
    { id: "all", label: "All" },
    { id: "hide", label: "Hide drafts" },
    { id: "only", label: "Only drafts" },
  ],
  review: [
    { id: "all", label: "All" },
    { id: "required", label: "Review required" },
    { id: "approved", label: "Approved" },
    { id: "changes", label: "Changes requested" },
  ],
  checks: [
    { id: "all", label: "All" },
    { id: "passing", label: "Passing" },
    { id: "failing", label: "Failing" },
    { id: "running", label: "Running" },
  ],
  chat: [
    { id: "any", label: "Any" },
    { id: "chat", label: "Opened by a Chat" },
    { id: "none", label: "No Chat" },
  ],
};

const TOKEN = /(-?)(label|author|repo|is):("[^"]*"|\S+)/gi;

/** Splits a search box into free words and `label:`, `author:`, `repo:`, `is:draft` terms, GitHub style. */
export function parsePullRequestQuery(text) {
  const query = { words: [], labels: [], authors: [], repos: [], notLabels: [], notAuthors: [], notRepos: [], draft: null };
  const rest = String(text ?? "").replace(TOKEN, (_all, not, key, raw) => {
    const value = raw.replace(/^"|"$/g, "").toLowerCase();
    if (!value) return " ";
    const kind = key.toLowerCase();
    if (kind === "label") (not ? query.notLabels : query.labels).push(value);
    else if (kind === "author") (not ? query.notAuthors : query.authors).push(value);
    else if (kind === "repo") (not ? query.notRepos : query.repos).push(value);
    else if (value === "draft") query.draft = !not;
    return " ";
  });
  query.words = rest.toLowerCase().split(/\s+/).filter(Boolean);
  return query;
}

const repoMatches = (item, repo) => item.repo.toLowerCase() === repo || item.repo.toLowerCase().endsWith(`/${repo}`);

function matchesQuery(item, query) {
  const haystack = `${item.title} #${item.number} ${item.repo} ${item.author?.login ?? ""} ${item.headRefName ?? ""}`.toLowerCase();
  if (!query.words.every((word) => haystack.includes(word))) return false;
  const labels = new Set(item.labels.map((label) => label.name.toLowerCase()));
  if (!query.labels.every((label) => labels.has(label))) return false;
  if (query.authors.length && !query.authors.includes((item.author?.login ?? "").toLowerCase())) return false;
  if (query.repos.length && !query.repos.some((repo) => repoMatches(item, repo))) return false;
  if (query.notLabels.some((label) => labels.has(label))) return false;
  if (query.notAuthors.includes((item.author?.login ?? "").toLowerCase())) return false;
  if (query.notRepos.some((repo) => repoMatches(item, repo))) return false;
  if (query.draft !== null && item.isDraft !== query.draft) return false;
  return true;
}

function matchesFilters(item, filters) {
  if (filters.involvement === "review" && !item.reviewRequested) return false;
  if (filters.involvement === "authored" && !item.authored) return false;
  if (filters.author && (item.author?.login ?? "") !== filters.author) return false;
  if (filters.label && !item.labels.some((label) => label.name === filters.label)) return false;
  if (filters.draft === "hide" && item.isDraft) return false;
  if (filters.draft === "only" && !item.isDraft) return false;
  if (filters.review === "required" && item.reviewDecision !== "REVIEW_REQUIRED") return false;
  if (filters.review === "approved" && item.reviewDecision !== "APPROVED") return false;
  if (filters.review === "changes" && item.reviewDecision !== "CHANGES_REQUESTED") return false;
  if (filters.checks === "passing" && item.checks.state !== "pass") return false;
  if (filters.checks === "failing" && item.checks.state !== "fail") return false;
  if (filters.checks === "running" && item.checks.state !== "running") return false;
  if (filters.chat === "chat" && !item.chats.length) return false;
  if (filters.chat === "none" && item.chats.length) return false;
  if (filters.project && !item.projects.some((project) => project.path === filters.project)) return false;
  if (filters.state !== "all" && item.state !== filters.state.toUpperCase()) return false;
  return true;
}

export function filterPullRequests(items, filters = PULL_REQUEST_FILTER_DEFAULTS, text = "") {
  const query = parsePullRequestQuery(text);
  return items.filter((item) => matchesFilters(item, filters) && matchesQuery(item, query));
}

/** How many filters differ from the defaults, for the Filters button's count. The state filter is not counted. */
export function activePullRequestFilters(filters) {
  return Object.keys(PULL_REQUEST_FILTER_DEFAULTS).filter((key) => key !== "state" && filters[key] !== PULL_REQUEST_FILTER_DEFAULTS[key]).length;
}

const reviewed = (item) => item.reviewDecision === "APPROVED" || item.reviewDecision === null;

/** Nothing is left but the merge: approved, or no review required and the checks passed. */
export function pullRequestReady(item) {
  if (item.isDraft || item.mergeable !== "MERGEABLE" || !reviewed(item)) return false;
  return item.checks.state === "pass" || (item.checks.state === "none" && item.reviewDecision === "APPROVED");
}

function readiness(item) {
  if (item.isDraft) return 5;
  if (item.checks.state === "fail" || item.mergeable === "CONFLICTING" || item.reviewDecision === "CHANGES_REQUESTED") return 4;
  if (item.checks.state === "running") return 3;
  if (item.reviewDecision === "REVIEW_REQUIRED") return 2;
  if (reviewed(item)) return item.checks.state === "pass" || item.checks.state === "none" ? 0 : 1;
  return 1;
}

function blocked(item) {
  if (item.reviewRequested) return 0;
  if (item.authored && (item.checks.state === "fail" || item.reviewDecision === "CHANGES_REQUESTED" || item.mergeable === "CONFLICTING")) return 1;
  return 2;
}

const time = (value) => Date.parse(value ?? "") || 0;
const size = (item) => (item.additions ?? 0) + (item.deletions ?? 0);
const COMPARE = {
  updated: (a, b) => time(b.updatedAt) - time(a.updatedAt),
  readiness: (a, b) => readiness(a) - readiness(b),
  blocked: (a, b) => blocked(a) - blocked(b),
  newest: (a, b) => time(b.createdAt) - time(a.createdAt),
  oldest: (a, b) => time(a.createdAt) - time(b.createdAt),
  largest: (a, b) => size(b) - size(a),
  smallest: (a, b) => size(a) - size(b),
};

export function sortPullRequests(items, sort = "updated") {
  const compare = COMPARE[sort] ?? COMPARE.updated;
  return [...items].sort((a, b) => compare(a, b) || COMPARE.updated(a, b) || a.url.localeCompare(b.url));
}

/** The short checks text a row shows: `9/9`, `4/9` while running, `1 failed`, or empty with no checks. */
export function pullRequestChecksLabel(checks) {
  const counted = checks.total - checks.skipped;
  if (checks.failed) return `${checks.failed} failed`;
  return counted ? `${checks.passed}/${counted}` : "";
}

/** The checks summary the hover card and the panel lead with: `1 failed · 2 running · 6 passed`. */
export function pullRequestChecksSummary(checks) {
  return [
    checks.failed && `${checks.failed} failed`,
    checks.running && `${checks.running} running`,
    checks.passed && `${checks.passed} passed`,
    checks.skipped && `${checks.skipped} skipped`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The review badge a row shows when it has no Review for me button. */
export function pullRequestReviewBadge(item) {
  if (item.state === "MERGED") return { label: "Merged", tone: "purple" };
  if (item.state === "CLOSED") return { label: "Closed", tone: "red" };
  if (item.isDraft) return { label: "Draft", tone: "neutral" };
  if (item.reviewDecision === "CHANGES_REQUESTED") return { label: "Changes requested", tone: "red" };
  if (item.reviewDecision === "APPROVED") return { label: "Approved", tone: "green" };
  if (item.reviewDecision === "REVIEW_REQUIRED") return { label: "Review required", tone: "orange" };
  return { label: "No review", tone: "neutral" };
}

/** The values the Author, Labels and Project submenus offer, from the PRs loaded. */
export function pullRequestFilterValues(items) {
  const authors = new Set();
  const labels = new Set();
  const projects = new Map();
  for (const item of items) {
    if (item.author?.login) authors.add(item.author.login);
    for (const label of item.labels) labels.add(label.name);
    for (const project of item.projects) if (!projects.has(project.path)) projects.set(project.path, project.name);
  }
  const byName = (a, b) => a.localeCompare(b);
  return {
    authors: [...authors].sort(byName),
    labels: [...labels].sort(byName),
    projects: [...projects].map(([path, name]) => ({ path, name })).sort((a, b) => byName(a.name, b.name)),
  };
}

/**
 * One list from every computer's answer. A PR two computers both see shows once, from the first online computer in
 * `lists` order, with every computer's Projects and Chats.
 */
export function mergePullRequestLists(lists) {
  const byUrl = new Map();
  const ordered = [...lists].sort((a, b) => Number(Boolean(a.offline)) - Number(Boolean(b.offline)));
  for (const { computerId, list, offline } of ordered) {
    for (const item of list?.items ?? []) {
      const projects = item.projects.map((project) => ({ ...project, computerId }));
      const chats = item.chats.map((chat) => ({ ...chat, computerId }));
      const seen = byUrl.get(item.url);
      if (seen) {
        seen.projects.push(...projects);
        seen.chats.push(...chats);
        seen.computerIds.push(computerId);
        continue;
      }
      byUrl.set(item.url, { ...item, projects, chats, computerId, computerIds: [computerId], offline: Boolean(offline) });
    }
  }
  return [...byUrl.values()];
}

const CHIP_FILTERS = [
  { key: "state", title: "State" },
  { key: "involvement", title: "Involvement" },
  { key: "author", title: "Author" },
  { key: "label", title: "Label" },
];
const MORE_FILTERS = [
  { key: "review", title: "Review" },
  { key: "checks", title: "Checks" },
  { key: "draft", title: "Draft" },
  { key: "chat", title: "Chat" },
  { key: "project", title: "Project" },
];

function filterOptions(key, values) {
  if (key === "author") return [{ value: null, label: "Anyone" }, ...values.authors.map((login) => ({ value: login, label: login }))];
  if (key === "label") return [{ value: null, label: "Any label" }, ...values.labels.map((name) => ({ value: name, label: name }))];
  if (key === "project") return [{ value: null, label: "All Projects" }, ...values.projects.map((project) => ({ value: project.path, label: project.name }))];
  return PULL_REQUEST_FILTER_CHOICES[key].map((choice) => ({ value: choice.id, label: choice.label }));
}

function filterChip(filters, values, { key, title }) {
  const current = filters[key] ?? null;
  const options = filterOptions(key, values).map((option) => ({ ...option, checked: option.value === current }));
  const picked = options.find((option) => option.checked)?.label ?? current ?? "";
  const open = key === "author" || key === "label";
  return { id: key, title, value: open && current === null ? title : picked, changed: current !== PULL_REQUEST_FILTER_DEFAULTS[key], options };
}

/** Whether the sort or any filter, State included, is off its default: the list shows Reset then. */
export function pullRequestFiltersChanged(filters, sort) {
  return sort !== PULL_REQUEST_SORT_DEFAULT || Object.keys(PULL_REQUEST_FILTER_DEFAULTS).some((key) => filters[key] !== PULL_REQUEST_FILTER_DEFAULTS[key]);
}

/** The chip row over the list: Sort, State, Involvement, Author and Label, then More holding the other filters. */
export function pullRequestChips(filters, sort, values) {
  const sortOptions = PULL_REQUEST_SORTS.map((choice) => ({ value: choice.id, label: choice.label, checked: choice.id === sort }));
  const more = MORE_FILTERS.map((entry) => filterChip(filters, values, entry));
  const count = more.filter((group) => group.changed).length;
  return [
    {
      id: "sort",
      title: "Sort",
      value: "Sort",
      changed: sort !== PULL_REQUEST_SORT_DEFAULT,
      options: sortOptions,
    },
    ...CHIP_FILTERS.map((entry) => filterChip(filters, values, entry)),
    { id: "more", title: "More", value: count ? `More · ${count}` : "More", changed: count > 0, options: [], groups: more },
  ];
}

export const PULL_REQUEST_BADGES = {
  conflict: "Conflicts",
  failed: "Checks failed",
  changes: "Changes requested",
  running: "Checks running",
  ready: "Approved, checks passed",
};

/** The one status an open PR's state icon carries in its corner, most urgent first; null when nothing stands out. */
export function pullRequestBadge(item) {
  if (item.state !== "OPEN") return null;
  if (item.mergeable === "CONFLICTING") return "conflict";
  if (item.checks.state === "fail") return "failed";
  if (item.reviewDecision === "CHANGES_REQUESTED") return "changes";
  if (item.checks.state === "running") return "running";
  if (item.reviewDecision === "APPROVED" && item.checks.state === "pass") return "ready";
  return null;
}

/** Which of a row's trailing status icons the state icon's badge already shows, so the row draws each status once. */
export function pullRequestBadgeShows(badge) {
  return {
    conflict: badge === "conflict",
    checks: badge === "failed" || badge === "running" || badge === "ready",
    review: badge === "changes" || badge === "ready",
  };
}

const branchKey = (repo, branch) => `${repo.toLowerCase()}\0${branch}`;

/** For each stacked PR, the listed PR in the same repository whose head branch is its base; an open one wins over a closed one. */
export function pullRequestParents(items) {
  const heads = new Map();
  for (const item of items) {
    if (!item.headRefName) continue;
    const key = branchKey(item.repo, item.headRefName);
    const seen = heads.get(key);
    if (!seen || (seen.state !== "OPEN" && item.state === "OPEN")) heads.set(key, item);
  }
  const parents = new Map();
  for (const item of items) {
    const parent = item.baseRefName ? heads.get(branchKey(item.repo, item.baseRefName)) : undefined;
    if (parent && parent.url !== item.url) parents.set(item.url, parent);
  }
  return parents;
}

/** For each row of a shown list, whether a stack line joins it to the row below: one is the other's base PR. */
export function pullRequestStackLinks(items, parents = pullRequestParents(items)) {
  return items.map((item, index) => {
    const next = items[index + 1];
    if (!next) return false;
    return parents.get(next.url)?.url === item.url || parents.get(item.url)?.url === next.url;
  });
}

/**
 * The stack a PR sits in, the tip first and the PR on the base branch last, with its place counted from the base
 * ("2 of 3"); null when the PR isn't stacked. A PR with several stacked on it follows the one updated last.
 */
export function pullRequestStack(items, url) {
  const parents = pullRequestParents(items);
  const current = items.find((item) => item.url === url);
  if (!current) return null;
  const children = new Map();
  for (const item of items) {
    const parent = parents.get(item.url);
    if (!parent) continue;
    const seen = children.get(parent.url);
    if (!seen || time(item.updatedAt) > time(seen.updatedAt)) children.set(parent.url, item);
  }
  const chain = [current];
  const seen = new Set([current.url]);
  for (let child = children.get(current.url); child && !seen.has(child.url); child = children.get(child.url)) {
    seen.add(child.url);
    chain.unshift(child);
  }
  for (let parent = parents.get(current.url); parent && !seen.has(parent.url); parent = parents.get(parent.url)) {
    seen.add(parent.url);
    chain.push(parent);
  }
  if (chain.length < 2) return null;
  const last = chain[chain.length - 1];
  return { items: chain, position: chain.length - chain.indexOf(current), base: last.baseRefName };
}
