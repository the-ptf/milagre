import { test } from "node:test";
import assert from "node:assert/strict";
import { type PullRequestList, type PullRequestListItem, type PullRequestRow } from "@milagre/shared/pull-request-list";
import { createPullRequestsStore, type PullRequestsDisk, type PullRequestsHost } from "./pull-requests-store.ts";
import {
  PULL_REQUESTS_DEFAULTS,
  RESET_FILTERS,
  applyFilterChoice,
  filtersChanged,
  mentionsUrl,
  pullRequestChipMenus,
  reviewPrompt,
  reviewingUrls,
} from "./pull-requests-page.ts";

const item = (number: number, patch: Partial<PullRequestListItem> = {}): PullRequestListItem => ({
  url: `https://github.com/o/r/pull/${number}`,
  repo: "o/r",
  number,
  title: `PR ${number}`,
  state: "OPEN",
  isDraft: false,
  author: { login: "ana", avatarUrl: null },
  headRefName: "feat",
  baseRefName: "main",
  additions: 1,
  deletions: 1,
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-02T00:00:00Z",
  mergeable: null,
  reviewDecision: null,
  reviewRequested: false,
  authored: false,
  labels: [],
  checks: { state: "none", passed: 0, failed: 0, running: 0, skipped: 0, total: 0 },
  projects: [{ path: "/p", name: "p", cwd: "/p" }],
  chats: [],
  ...patch,
});
const list = (items: PullRequestListItem[], errors: string[] = []): PullRequestList => ({ viewer: "ana", fetchedAt: 0, repos: ["o/r"], items, errors });

function host(hostId: string, answer: () => Promise<unknown>, online = true): PullRequestsHost & { calls: unknown[][] } {
  const calls: unknown[][] = [];
  return {
    hostId,
    online,
    calls,
    client: {
      call: async <T>(method: string, args: unknown[]) => {
        calls.push([method, ...args]);
        return (await answer()) as T;
      },
    },
  };
}

test("merges computers with the connected one first and passes state and force", async () => {
  const store = createPullRequestsStore();
  const here = host("here", async () => list([item(1)]));
  const there = host("there", async () => list([item(1), item(2)]));
  await store.read([here, there], "merged", true);
  assert.deepEqual(here.calls, [["pull-requests:list", { state: "merged", force: true }]]);
  const view = store.view(["here", "there"], "merged");
  assert.deepEqual(
    view.rows.map((row) => [row.number, row.computerId, row.computerIds]),
    [
      [1, "here", ["here", "there"]],
      [2, "there", ["there"]],
    ],
  );
  assert.equal(view.loaded, true);
  assert.equal(view.reading, false);
});

test("a state change shows nothing from the old state until that state is read", async () => {
  const store = createPullRequestsStore();
  const here = host("here", async () => list([item(1)]));
  await store.read([here], "open");
  const switching = store.view(["here"], "merged");
  assert.deepEqual(switching.rows, []);
  assert.equal(switching.loaded, false, "The page shows loading rows, not an empty list");
});

test("a computer that fails keeps its last list, marked offline, and an older one is left out", async () => {
  const store = createPullRequestsStore();
  let fail = false;
  const flaky = host("flaky", async () => {
    if (fail) throw new Error("socket closed");
    return list([item(3)]);
  });
  const old = host("old", async () => {
    throw new Error("Command is not available from mobile");
  });
  await store.read([flaky, old], "open");
  fail = true;
  await store.read([flaky, old], "open");
  const view = store.view(["flaky", "old"], "open");
  assert.deepEqual(
    view.rows.map((row) => [row.number, row.offline]),
    [[3, true]],
  );
  assert.equal(view.error, "");
  assert.equal(view.older, false);
  assert.equal(store.view(["old"], "open").older, true);
});

test("an unreachable computer dims what it had without calling it", async () => {
  const store = createPullRequestsStore();
  const box = host("box", async () => list([item(4)]));
  await store.read([box], "open");
  const asleep = { ...box, online: false };
  await store.read([asleep], "open");
  assert.equal(box.calls.length, 1);
  assert.equal(store.view(["box"], "open").rows[0]?.offline, true);
});

test("shows the first gh error, and a failure only when nothing loaded", async () => {
  const store = createPullRequestsStore();
  await store.read([host("a", async () => list([], ["gh: not logged in"])), host("b", async () => Promise.reject(new Error("timed out")))], "open");
  assert.equal(store.view(["a", "b"], "open").error, "gh: not logged in");
  const lone = createPullRequestsStore();
  await lone.read([host("b", async () => Promise.reject(new Error("timed out")))], "open");
  assert.equal(lone.view(["b"], "open").error, "timed out");
});

test("a slow answer from an earlier read never replaces a newer one", async () => {
  const store = createPullRequestsStore();
  let release: (value: unknown) => void = () => {};
  let first = true;
  const box = host("box", () => {
    if (!first) return Promise.resolve(list([item(6)]));
    first = false;
    return new Promise((resolve) => {
      release = resolve;
    });
  });
  const slow = store.read([box], "open");
  await store.read([box], "open");
  release(list([item(5)]));
  await slow;
  assert.deepEqual(
    store.view(["box"], "open").rows.map((row) => row.number),
    [6],
  );
});

test("loaded waits for an answer for the state in view", async () => {
  const store = createPullRequestsStore();
  await store.read([host("a", async () => list([]))], "open");
  assert.equal(store.view(["a"], "open").loaded, true);
  assert.equal(store.view(["a"], "closed").loaded, false);
  assert.equal(store.view([], "closed").loaded, true);
});

const rows = [
  { ...item(1, { labels: [{ name: "bug", color: "f00" }], author: { login: "jo", avatarUrl: null } }), computerId: "a", computerIds: ["a"], offline: false },
] as unknown as PullRequestRow[];

test("each chip opens its own choices, checked where it stands, and More a submenu per filter", () => {
  const chips = pullRequestChipMenus(PULL_REQUESTS_DEFAULTS, rows);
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
    chips[1]!.sections[0]!.items.filter((choice) => choice.checked).map((choice) => choice.id),
    ["state:open"],
  );
  assert.deepEqual(
    chips[3]!.sections[0]!.items.map((choice) => [choice.id, choice.checked]),
    [
      ["any:author", true],
      ["author:jo", false],
    ],
  );
  const more = chips[5]!.sections[0]!.items;
  assert.deepEqual(
    more.map((entry) => [entry.id, entry.subtitle]),
    [
      ["review", "All"],
      ["checks", "All"],
      ["draft", "All"],
      ["chat", "Any"],
      ["project", "All Projects"],
    ],
  );
  assert.equal(more[1]!.submenu![2]!.id, "checks:failing");
});

test("choices change one filter, Any clears it, reset goes back to every default", () => {
  let settings = applyFilterChoice(PULL_REQUESTS_DEFAULTS, "label:area:mobile");
  assert.equal(settings.filters.label, "area:mobile");
  settings = applyFilterChoice(settings, "checks:failing");
  settings = applyFilterChoice(settings, "state:merged");
  settings = applyFilterChoice(settings, "sort:largest");
  assert.equal(filtersChanged(settings), true);
  assert.equal(settings.sort, "largest");
  assert.equal(applyFilterChoice(settings, "any:label").filters.label, null);
  assert.equal(applyFilterChoice(settings, "checks:sideways"), settings);
  assert.equal(applyFilterChoice(settings, "sort:sideways"), settings);
  const reset = applyFilterChoice(settings, RESET_FILTERS);
  assert.deepEqual(reset, PULL_REQUESTS_DEFAULTS);
  assert.equal(filtersChanged(reset), false);
  assert.equal(filtersChanged(applyFilterChoice(PULL_REQUESTS_DEFAULTS, "state:all")), true);
});

test("the review prompt names the PR and forbids writing to GitHub", () => {
  const prompt = reviewPrompt({ url: "https://github.com/o/r/pull/7", repo: "o/r", number: 7, title: "Fix it" });
  assert.match(prompt, /^Review pull request https:\/\/github\.com\/o\/r\/pull\/7 \(o\/r#7: Fix it\)\./);
  assert.match(prompt, /Don't push, comment on GitHub, approve or merge\.$/);
});

test("an open task reviewing a PR marks only that PR", () => {
  const url = "https://github.com/o/r/pull/12";
  assert.equal(mentionsUrl(`Review pull request ${url} (o/r#12)`, url), true);
  assert.equal(mentionsUrl(`Review ${url}3 now`, url), false);
  assert.equal(mentionsUrl(`See ${url}/files`, url), false);
  assert.equal(mentionsUrl(`Review ${url}`, url), true);
  const other = "https://github.com/o/r/pull/9";
  const items = [
    { task: { prompt: `Review ${url}.` }, column: "running", kind: "chat" },
    { task: { prompt: `Review ${other}.` }, column: "done", kind: "chat" },
    { task: { prompt: `Review ${other}.` }, column: "needs", kind: "failed" },
  ];
  assert.deepEqual([...reviewingUrls([url, other], items)], [url]);
});

test("a saved list paints before the computer answers and the fresh answer replaces and saves it", async () => {
  const written: PullRequestList[] = [];
  const disk: PullRequestsDisk = { read: async () => list([item(9)]), write: (_host, _state, saved) => void written.push(saved) };
  const store = createPullRequestsStore(disk);
  let answer!: (value: unknown) => void;
  const here = host("here", () => new Promise((resolve) => (answer = resolve)));
  const reading = store.read([here], "open");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    store.view(["here"], "open").rows.map((row) => row.number),
    [9],
  );
  assert.equal(store.view(["here"], "open").loaded, true);
  answer(list([item(1)]));
  await reading;
  assert.deepEqual(
    store.view(["here"], "open").rows.map((row) => row.number),
    [1],
  );
  assert.deepEqual(
    written.map((saved) => saved.items.map((entry) => entry.number)),
    [[1]],
  );
});

test("a failed read of another state shows and saves nothing from the state before it", async () => {
  const written: [string, PullRequestList][] = [];
  const disk: PullRequestsDisk = { read: async () => null, write: (_host, state, saved) => void written.push([state, saved]) };
  const store = createPullRequestsStore(disk);
  let fail = false;
  const here = host("here", async () => {
    if (fail) throw new Error("socket closed");
    return list([item(1)]);
  });
  await store.read([here], "open");
  fail = true;
  await store.read([here], "merged");
  assert.deepEqual(store.view(["here"], "merged").rows, []);
  assert.deepEqual(
    written.map(([state]) => state),
    ["open"],
  );
});

test("a saved list that lands after the computer failed still shows", async () => {
  let restore!: (value: PullRequestList | null) => void;
  const disk: PullRequestsDisk = { read: () => new Promise((resolve) => (restore = resolve)), write: () => {} };
  const store = createPullRequestsStore(disk);
  await store.read([host("here", async () => Promise.reject(new Error("socket closed")))], "merged");
  restore(list([item(9)]));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    store.view(["here"], "merged").rows.map((row) => [row.number, row.offline]),
    [[9, true]],
  );
});

test("a saved list that lands while the computer fails stays on screen", async () => {
  let restore!: (value: PullRequestList | null) => void;
  const disk: PullRequestsDisk = { read: () => new Promise((resolve) => (restore = resolve)), write: () => {} };
  const store = createPullRequestsStore(disk);
  let fail!: (error: Error) => void;
  const here = host("here", () => new Promise((_resolve, reject) => (fail = reject)));
  const reading = store.read([here], "merged");
  restore(list([item(9)]));
  await new Promise((resolve) => setImmediate(resolve));
  fail(new Error("socket closed"));
  await reading;
  assert.deepEqual(
    store.view(["here"], "merged").rows.map((row) => row.number),
    [9],
  );
});

test("an older page never replaces a list read after it asked, and only landed reads count as settled", async () => {
  let answer: (more: boolean) => Promise<unknown> = async () => ({ ...list([item(1)]), hasMore: true });
  const here = host("here", () => answer(false));
  here.client!.call = async <T>(_method: string, args: unknown[]) => (await answer((args[0] as { more?: boolean }).more === true)) as T;
  const store = createPullRequestsStore();
  await store.read([here], "merged");
  const settled = store.view(["here"], "merged").settled;
  let releasePage!: () => void;
  answer = (more) =>
    more
      ? new Promise((resolve) => (releasePage = () => resolve({ ...list([item(1), item(2)]), hasMore: true })))
      : Promise.resolve({ ...list([item(5)]), hasMore: true });
  const paging = store.more([here], "merged");
  await store.read([here], "merged");
  releasePage();
  await paging;
  assert.deepEqual(
    store.view(["here"], "merged").rows.map((row) => row.number),
    [5],
  );
  assert.equal(store.view(["here"], "merged").settled, settled + 1, "the dropped page doesn't count");
  answer = async () => ({ ...list([item(5)]), hasMore: true, pages: 1 });
  await store.read([here], "merged");
  const before = store.view(["here"], "merged").settled;
  answer = async (more) => {
    if (more) throw new Error("socket closed");
    return list([item(5)]);
  };
  await store.more([here], "merged");
  answer = async () => ({ ...list([item(5)], ["GitHub didn't answer"]), hasMore: true, pages: 1 });
  await store.more([here], "merged");
  assert.equal(store.view(["here"], "merged").settled, before, "a failed page doesn't ask again");
  answer = async () => ({ ...list([item(5)]), hasMore: true, pages: 2 });
  await store.more([here], "merged");
  assert.equal(store.view(["here"], "merged").settled, before + 1, "a page that got further asks again, even with no new rows");
});

test("a saved list never overwrites a fresher answer and is capped at 300 rows", async () => {
  const written: PullRequestList[] = [];
  let release!: (value: PullRequestList | null) => void;
  const disk: PullRequestsDisk = { read: () => new Promise((resolve) => (release = resolve)), write: (_host, _state, saved) => void written.push(saved) };
  const store = createPullRequestsStore(disk);
  const many = Array.from({ length: 305 }, (_, index) => item(index + 1));
  await store.read([host("here", async () => list(many))], "merged");
  release(list([item(9)]));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(store.view(["here"], "merged").rows.length, 305);
  assert.equal(written[0]?.items.length, 300);
  assert.equal(written[0]?.hasMore, true);
});

test("more asks each computer with older rows once at a time and keeps the whole list", async () => {
  const store = createPullRequestsStore();
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const here = host("here", async () => {
    calls++;
    if (calls === 1) return { ...list([item(1)]), hasMore: true };
    await gate;
    return list([item(1), item(2)]);
  });
  const there = host("there", async () => list([item(3)]));
  await store.read([here, there], "merged");
  assert.equal(store.view(["here", "there"], "merged").hasMore, true);
  const first = store.more([here, there], "merged");
  await store.more([here, there], "merged");
  release();
  await first;
  assert.deepEqual(here.calls[1], ["pull-requests:list", { state: "merged", more: true }]);
  assert.equal(here.calls.length, 2);
  assert.equal(there.calls.length, 1);
  assert.deepEqual(
    store.view(["here", "there"], "merged").rows.map((row) => row.number),
    [1, 2, 3],
  );
  assert.equal(store.view(["here", "there"], "merged").hasMore, false);
});
