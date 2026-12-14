import assert from "node:assert/strict";
import test from "node:test";
import {
  PULL_REQUEST_FILTER_DEFAULTS,
  activePullRequestFilters,
  filterPullRequests,
  mergePullRequestLists,
  parsePullRequestQuery,
  pullRequestChecksLabel,
  pullRequestChecksSummary,
  pullRequestFilterValues,
  pullRequestBadge,
  pullRequestBadgeShows,
  pullRequestChips,
  pullRequestFiltersChanged,
  pullRequestParents,
  pullRequestReviewBadge,
  pullRequestStack,
  pullRequestStackLinks,
  sortPullRequests,
} from "./pull-request-list.mjs";
import type { PullRequestList, PullRequestListItem } from "./pull-request-list.d.mts";

const checks = (passed: number, failed = 0, running = 0, skipped = 0) => ({
  state: failed ? ("fail" as const) : running ? ("running" as const) : passed ? ("pass" as const) : ("none" as const),
  passed,
  failed,
  running,
  skipped,
  total: passed + failed + running + skipped,
});

function pr(number: number, change: Partial<PullRequestListItem> = {}): PullRequestListItem {
  return {
    url: `https://github.com/acme/web/pull/${number}`,
    repo: "acme/web",
    number,
    title: `Change ${number}`,
    state: "OPEN",
    isDraft: false,
    author: { login: "dana", avatarUrl: null },
    headRefName: `branch-${number}`,
    baseRefName: "main",
    additions: 10,
    deletions: 2,
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-02T00:00:00Z",
    mergeable: "MERGEABLE",
    reviewDecision: null,
    reviewRequested: false,
    authored: false,
    labels: [],
    checks: checks(3),
    projects: [{ path: "/code/web", name: "web", cwd: "/code/web" }],
    chats: [],
    ...change,
  };
}

test("the search box reads GitHub-style terms and free words", () => {
  assert.deepEqual(parsePullRequestQuery('fix label:bug author:Dana repo:web is:draft "login"'), {
    words: ["fix", '"login"'],
    labels: ["bug"],
    authors: ["dana"],
    repos: ["web"],
    notLabels: [],
    notAuthors: [],
    notRepos: [],
    draft: true,
  });
  assert.equal(parsePullRequestQuery("-is:draft").draft, false);
  assert.deepEqual(parsePullRequestQuery('label:"needs review"').labels, ["needs review"]);
});

test("a leading minus excludes labels, authors and repos like GitHub", () => {
  const query = parsePullRequestQuery("-label:WIP -author:Bot -repo:a/b");
  assert.deepEqual([query.notLabels, query.notAuthors, query.notRepos], [["wip"], ["bot"], ["a/b"]]);
  assert.deepEqual([query.labels, query.authors, query.repos], [[], [], []]);
  const items = [pr(1, { labels: [{ name: "wip", color: "d73a4a" }] }), pr(2, { author: { login: "bot", avatarUrl: null } }), pr(3, { repo: "a/b" }), pr(4)];
  const numbers = (text: string) => filterPullRequests(items, PULL_REQUEST_FILTER_DEFAULTS, text).map((item) => item.number);
  assert.deepEqual(numbers("-label:wip"), [2, 3, 4]);
  assert.deepEqual(numbers("-author:bot"), [1, 3, 4]);
  assert.deepEqual(numbers("-repo:a/b"), [1, 2, 4]);
  assert.deepEqual(numbers("-repo:b"), [1, 2, 4]);
  assert.deepEqual(numbers("-label:wip -author:bot -repo:a/b"), [4]);
});

test("search matches title, number, author, labels and repo", () => {
  const items = [pr(1, { title: "Fix login", labels: [{ name: "bug", color: "d73a4a" }] }), pr(2, { author: { login: "lee", avatarUrl: null } })];
  assert.deepEqual(
    filterPullRequests(items, PULL_REQUEST_FILTER_DEFAULTS, "login").map((item) => item.number),
    [1],
  );
  assert.deepEqual(
    filterPullRequests(items, PULL_REQUEST_FILTER_DEFAULTS, "#2").map((item) => item.number),
    [2],
  );
  assert.deepEqual(
    filterPullRequests(items, PULL_REQUEST_FILTER_DEFAULTS, "label:bug").map((item) => item.number),
    [1],
  );
  assert.deepEqual(
    filterPullRequests(items, PULL_REQUEST_FILTER_DEFAULTS, "author:lee").map((item) => item.number),
    [2],
  );
  assert.equal(filterPullRequests(items, PULL_REQUEST_FILTER_DEFAULTS, "repo:other").length, 0);
});

test("filters narrow by involvement, checks, review, drafts, Chats and Project", () => {
  const items = [
    pr(1, { reviewRequested: true }),
    pr(2, { authored: true, isDraft: true, chats: [{ projectPath: "/code/web", chatId: 4, title: "Login" }] }),
    pr(3, { checks: checks(2, 1), reviewDecision: "CHANGES_REQUESTED" }),
    pr(4, { state: "MERGED", projects: [{ path: "/code/api", name: "api", cwd: "/code/api" }] }),
  ];
  const numbers = (change: Partial<typeof PULL_REQUEST_FILTER_DEFAULTS>) =>
    filterPullRequests(items, { ...PULL_REQUEST_FILTER_DEFAULTS, ...change }).map((item) => item.number);
  assert.deepEqual(numbers({}), [1, 2, 3]);
  assert.deepEqual(numbers({ state: "all" }), [1, 2, 3, 4]);
  assert.deepEqual(numbers({ state: "merged" }), [4]);
  assert.deepEqual(numbers({ involvement: "review" }), [1]);
  assert.deepEqual(numbers({ involvement: "authored" }), [2]);
  assert.deepEqual(numbers({ checks: "failing" }), [3]);
  assert.deepEqual(numbers({ review: "changes" }), [3]);
  assert.deepEqual(numbers({ draft: "hide" }), [1, 3]);
  assert.deepEqual(numbers({ draft: "only" }), [2]);
  assert.deepEqual(numbers({ chat: "chat" }), [2]);
  assert.deepEqual(numbers({ chat: "none" }), [1, 3]);
  assert.deepEqual(numbers({ state: "all", project: "/code/api" }), [4]);
  assert.equal(activePullRequestFilters({ ...PULL_REQUEST_FILTER_DEFAULTS, state: "all", chat: "chat", label: "bug" }), 2);
});

test("one flat list: review requests and your PRs are filters, not groups", () => {
  const items = [pr(1), pr(2, { authored: true }), pr(3, { reviewRequested: true })];
  assert.deepEqual(
    filterPullRequests(items).map((item) => item.number),
    [1, 2, 3],
  );
  assert.deepEqual(
    filterPullRequests(items, { ...PULL_REQUEST_FILTER_DEFAULTS, involvement: "authored" }).map((item) => item.number),
    [2],
  );
});

test("chips read the choice in use and fill once off their default", () => {
  const values = { authors: ["dana"], labels: ["bug"], projects: [{ path: "/code/web", name: "web" }] };
  const chips = pullRequestChips(PULL_REQUEST_FILTER_DEFAULTS, "updated", values);
  assert.deepEqual(
    chips.map((chip) => [chip.id, chip.value, chip.changed]),
    [
      ["sort", "Sort", false],
      ["state", "Open", false],
      ["involvement", "All PRs", false],
      ["author", "Author", false],
      ["label", "Label", false],
      ["more", "More", false],
    ],
  );
  assert.deepEqual(
    chips.at(-1)!.groups!.map((group) => group.id),
    ["review", "checks", "draft", "chat", "project"],
  );
  const changed = pullRequestChips({ ...PULL_REQUEST_FILTER_DEFAULTS, state: "merged", label: "bug", checks: "failing" }, "largest", values);
  assert.deepEqual(
    changed.map((chip) => [chip.id, chip.value, chip.changed]),
    [
      ["sort", "Sort", true],
      ["state", "Merged", true],
      ["involvement", "All PRs", false],
      ["author", "Author", false],
      ["label", "bug", true],
      ["more", "More · 1", true],
    ],
  );
  assert.deepEqual(
    changed[4]!.options.map((option) => [option.value, option.checked]),
    [
      [null, false],
      ["bug", true],
    ],
  );
  assert.equal(pullRequestFiltersChanged(PULL_REQUEST_FILTER_DEFAULTS, "updated"), false);
  assert.equal(pullRequestFiltersChanged({ ...PULL_REQUEST_FILTER_DEFAULTS, state: "all" }, "updated"), true);
  assert.equal(pullRequestFiltersChanged(PULL_REQUEST_FILTER_DEFAULTS, "oldest"), true);
});

test("the state icon's badge shows the most urgent status of an open PR", () => {
  const conflicting = pr(1, { mergeable: "CONFLICTING", checks: checks(1, 1), reviewDecision: "CHANGES_REQUESTED" });
  assert.equal(pullRequestBadge(conflicting), "conflict");
  assert.equal(pullRequestBadge(pr(1, { checks: checks(1, 1), reviewDecision: "CHANGES_REQUESTED" })), "failed");
  assert.equal(pullRequestBadge(pr(1, { checks: checks(1, 0, 2), reviewDecision: "CHANGES_REQUESTED" })), "changes");
  assert.equal(pullRequestBadge(pr(1, { checks: checks(1, 0, 2), reviewDecision: "APPROVED" })), "running");
  assert.equal(pullRequestBadge(pr(1, { reviewDecision: "APPROVED" })), "ready");
  assert.equal(pullRequestBadge(pr(1, { reviewDecision: "APPROVED", checks: checks(0) })), null);
  assert.equal(pullRequestBadge(pr(1)), null);
  assert.equal(pullRequestBadge(pr(1, { isDraft: true, checks: checks(1, 1) })), "failed");
  assert.equal(pullRequestBadge(pr(1, { state: "MERGED", mergeable: "CONFLICTING" })), null);
});

test("the trailing icons leave out only the status the badge already shows", () => {
  assert.deepEqual(pullRequestBadgeShows("conflict"), { conflict: true, checks: false, review: false });
  assert.deepEqual(pullRequestBadgeShows("failed"), { conflict: false, checks: true, review: false });
  assert.deepEqual(pullRequestBadgeShows("running"), { conflict: false, checks: true, review: false });
  assert.deepEqual(pullRequestBadgeShows("changes"), { conflict: false, checks: false, review: true });
  assert.deepEqual(pullRequestBadgeShows("ready"), { conflict: false, checks: true, review: true });
  assert.deepEqual(pullRequestBadgeShows(null), { conflict: false, checks: false, review: false });
});

test("a PR based on another listed PR's branch is stacked on it", () => {
  const items = [
    pr(3, { headRefName: "c", baseRefName: "b", updatedAt: "2026-11-03T00:00:00Z" }),
    pr(2, { headRefName: "b", baseRefName: "a" }),
    pr(9, { headRefName: "x", baseRefName: "main" }),
    pr(1, { headRefName: "a", baseRefName: "main" }),
    pr(4, { repo: "acme/api", url: "https://github.com/acme/api/pull/4", headRefName: "d", baseRefName: "a" }),
  ];
  const parents = pullRequestParents(items);
  assert.equal(parents.get(items[0]!.url)?.number, 2);
  assert.equal(parents.get(items[1]!.url)?.number, 1);
  assert.equal(parents.has(items[3]!.url), false);
  assert.equal(parents.has(items[4]!.url), false);
  assert.deepEqual(pullRequestStackLinks(items, parents), [true, false, false, false, false]);
  const stack = pullRequestStack(items, items[1]!.url)!;
  assert.deepEqual(
    stack.items.map((item) => item.number),
    [3, 2, 1],
  );
  assert.equal(stack.position, 2);
  assert.equal(stack.base, "main");
  assert.equal(pullRequestStack(items, items[2]!.url), null);
});

test("an open PR wins a branch a closed one also used, and a loop of bases ends", () => {
  const items = [
    pr(1, { headRefName: "a", baseRefName: "main", state: "CLOSED" }),
    pr(2, { headRefName: "a", baseRefName: "main" }),
    pr(3, { headRefName: "b", baseRefName: "a" }),
    pr(5, { headRefName: "p", baseRefName: "q" }),
    pr(6, { headRefName: "q", baseRefName: "p" }),
  ];
  assert.equal(pullRequestParents(items).get(items[2]!.url)?.number, 2);
  assert.deepEqual(
    pullRequestStack(items, items[3]!.url)!.items.map((item) => item.number),
    [6, 5],
  );
});

test("sorts by update time, size, age, readiness and what blocks you", () => {
  const items = [
    pr(1, { updatedAt: "2026-11-03T00:00:00Z", additions: 500, createdAt: "2026-10-01T00:00:00Z", checks: checks(2, 1) }),
    pr(2, { updatedAt: "2026-11-05T00:00:00Z", additions: 1, createdAt: "2026-11-01T00:00:00Z", reviewRequested: true }),
    pr(3, { updatedAt: "2026-11-04T00:00:00Z", additions: 50, createdAt: "2026-10-15T00:00:00Z", reviewDecision: "APPROVED" }),
  ];
  const order = (sort: Parameters<typeof sortPullRequests>[1]) => sortPullRequests(items, sort).map((item) => item.number);
  assert.deepEqual(order("updated"), [2, 3, 1]);
  assert.deepEqual(order("largest"), [1, 3, 2]);
  assert.deepEqual(order("smallest"), [2, 3, 1]);
  assert.deepEqual(order("newest"), [2, 3, 1]);
  assert.deepEqual(order("oldest"), [1, 3, 2]);
  assert.deepEqual(order("readiness"), [2, 3, 1]);
  assert.deepEqual(order("blocked")[0], 2);
});

test("checks read as passed over counted, or failures first", () => {
  assert.equal(pullRequestChecksLabel(checks(9)), "9/9");
  assert.equal(pullRequestChecksLabel(checks(4, 0, 5)), "4/9");
  assert.equal(pullRequestChecksLabel(checks(7, 2)), "2 failed");
  assert.equal(pullRequestChecksLabel(checks(6, 0, 0, 3)), "6/6");
  assert.equal(pullRequestChecksLabel(checks(0)), "");
  assert.equal(pullRequestChecksSummary(checks(6, 1, 2, 3)), "1 failed · 2 running · 6 passed · 3 skipped");
});

test("the review badge follows state, draft and review decision", () => {
  assert.equal(pullRequestReviewBadge(pr(1, { state: "MERGED" })).label, "Merged");
  assert.equal(pullRequestReviewBadge(pr(1, { isDraft: true, reviewDecision: "APPROVED" })).label, "Draft");
  assert.equal(pullRequestReviewBadge(pr(1, { reviewDecision: "CHANGES_REQUESTED" })).tone, "red");
  assert.equal(pullRequestReviewBadge(pr(1)).label, "No review");
});

test("filter menus offer the authors, labels and Projects loaded", () => {
  const values = pullRequestFilterValues([
    pr(1, { labels: [{ name: "ui", color: "fff" }], author: { login: "zed", avatarUrl: null } }),
    pr(2, { labels: [{ name: "bug", color: "fff" }] }),
  ]);
  assert.deepEqual(values.authors, ["dana", "zed"]);
  assert.deepEqual(values.labels, ["bug", "ui"]);
  assert.deepEqual(values.projects, [{ path: "/code/web", name: "web" }]);
});

test("a PR two computers see shows once, from an online computer, with both computers' Projects and Chats", () => {
  const list = (items: PullRequestListItem[]): PullRequestList => ({ viewer: "dana", fetchedAt: 1, repos: ["acme/web"], items, errors: [] });
  const merged = mergePullRequestLists([
    { computerId: "studio", list: list([pr(1, { title: "old copy", projects: [{ path: "/s/web", name: "web", cwd: "/s/web" }] })]), offline: true },
    { computerId: "local", list: list([pr(1, { chats: [{ projectPath: "/code/web", chatId: 2, title: "Login" }] }), pr(2)]) },
    { computerId: "mbp", list: null },
  ]);
  assert.equal(merged.length, 2);
  const first = merged.find((item) => item.number === 1)!;
  assert.equal(first.computerId, "local");
  assert.equal(first.offline, false);
  assert.equal(first.title, "Change 1");
  assert.deepEqual(first.computerIds, ["local", "studio"]);
  assert.deepEqual(
    first.projects.map((project) => [project.computerId, project.path]),
    [
      ["local", "/code/web"],
      ["studio", "/s/web"],
    ],
  );
  assert.deepEqual(first.chats, [{ projectPath: "/code/web", chatId: 2, title: "Login", computerId: "local" }]);
});
