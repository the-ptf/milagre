const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createPullRequestList, githubRepo, searchQueries, toChecks } = require("./pull-request-list.cjs");

const node = (number, change = {}) => ({
  number,
  title: `Change ${number}`,
  url: `https://github.com/acme/web/pull/${number}`,
  state: "OPEN",
  isDraft: false,
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-02T00:00:00Z",
  additions: 12,
  deletions: 3,
  mergeable: "MERGEABLE",
  reviewDecision: "REVIEW_REQUIRED",
  headRefName: `branch-${number}`,
  baseRefName: "main",
  author: { login: "lee", avatarUrl: "https://avatars.example/lee" },
  repository: { nameWithOwner: "acme/web" },
  labels: { nodes: [{ name: "bug", color: "d73a4a" }] },
  reviewRequests: { nodes: [{ requestedReviewer: { __typename: "User", login: "dana" } }] },
  commits: {
    nodes: [
      {
        commit: {
          statusCheckRollup: {
            state: "PENDING",
            contexts: {
              checkRunCountsByState: [
                { state: "SUCCESS", count: 6 },
                { state: "IN_PROGRESS", count: 2 },
                { state: "SKIPPED", count: 1 },
              ],
              statusContextCountsByState: [{ state: "FAILURE", count: 0 }],
            },
          },
        },
      },
    ],
  },
  ...change,
});

function fakeGh(answers) {
  const calls = [];
  const exec = async (command, args) => {
    assert.equal(command, "gh");
    if (args[0] === "auth") return { stdout: "token\n" };
    const query = args[args.indexOf("-f") + 1].replace(/^query=/, "");
    const q = args.find((arg) => arg.startsWith("q="))?.slice(2) ?? null;
    calls.push({ query, q, args });
    const answer = answers(query, q, args);
    if (answer instanceof Error) throw answer;
    return { stdout: JSON.stringify(answer) };
  };
  return { exec, calls };
}

const slim = (number, change = {}) => {
  const { additions: _additions, deletions: _deletions, commits, ...row } = node(number, change);
  return { ...row, commits: { nodes: [{ commit: { statusCheckRollup: { state: commits.nodes[0].commit.statusCheckRollup.state } } }] } };
};
const sized = (number) => ({ pullRequest: { additions: number * 10, deletions: number, commits: node(number).commits } });
const isStats = (query) => query.startsWith("query{p0:");
const statsAnswer = (query) => ({
  data: Object.fromEntries([...query.matchAll(/(p\d+):repository\([^)]*\)\{pullRequest\(number:(\d+)\)/g)].map(([, alias, n]) => [alias, sized(Number(n))])),
});
async function until(condition, what) {
  for (let turn = 0; turn < 1000; turn++) {
    if (condition()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.fail(`Timed out waiting for ${what}`);
}

const projects = [
  { path: "/code/web", name: "web", origin: "github.com/acme/web-old" },
  { path: "/code/web-2", name: "web 2", origin: "github.com/acme/web-old" },
  { path: "/code/gone", name: "gone", origin: "github.com/acme/gone" },
  { path: "/code/lab", name: "lab", origin: "gitlab.com/acme/lab" },
  { path: "/code/plain", name: "plain", origin: null },
];

test("resolves renamed repositories, drops unknown ones and searches once, then reads sizes and counts 25 PRs a query", async () => {
  const changed = [];
  const { exec, calls } = fakeGh((query) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" }, r1: null } };
    const nodes = Array.from({ length: 30 }, (_, index) => slim(index + 1, index === 1 ? { author: { login: "dana", avatarUrl: null } } : {}));
    return { data: { viewer: { login: "dana" }, search: { nodes } } };
  });
  const list = createPullRequestList({ exec, now: () => 1000, onChange: (state) => changed.push(state) });
  const chatsFor = (url) => (url.endsWith("/2") ? [{ projectPath: "/code/web", chatId: 3, title: "Login" }] : []);
  const result = await list.list({ projects, chatsFor });
  assert.deepEqual(result.repos, ["acme/web"]);
  assert.match(calls[0].query, /r0:repository\(owner:"acme",name:"web-old"\)/);
  assert.match(calls[0].query, /r1:repository\(owner:"acme",name:"gone"\)/);
  assert.equal(calls[1].q, "repo:acme/web is:pr is:open sort:updated-desc");
  assert.ok(calls[1].args.includes("first=99"));
  assert.doesNotMatch(calls[1].query, /additions|checkRunCountsByState/);
  assert.equal(result.viewer, "dana");
  assert.deepEqual(result.errors, []);
  const [first, second] = result.items;
  assert.equal(first.statsPending, true);
  assert.deepEqual(first.checks, { state: "running", passed: 0, failed: 0, running: 0, skipped: 0, total: 0 });
  assert.equal(first.reviewRequested, true);
  assert.deepEqual(first.labels, [{ name: "bug", color: "d73a4a" }]);
  assert.deepEqual(
    first.projects.map((project) => project.path),
    ["/code/web", "/code/web-2"],
  );
  assert.equal(first.projects[0].cwd, "/code/web");
  assert.equal(second.authored, true);
  assert.deepEqual(second.chats, [{ projectPath: "/code/web", chatId: 3, title: "Login" }]);

  await until(() => changed.length === 2, "the sizes");
  assert.deepEqual(changed, ["open", "open"]);
  assert.deepEqual(
    calls.filter((call) => isStats(call.query)).map((call) => call.query.match(/pullRequest\(/g).length),
    [25, 5],
  );
  const filled = (await list.list({ projects, chatsFor })).items[0];
  assert.equal(filled.statsPending, undefined);
  assert.equal(filled.additions, 10);
  assert.deepEqual(filled.checks, { state: "running", passed: 6, failed: 0, running: 2, skipped: 1, total: 9 });
  assert.equal(calls.filter((call) => call.q).length, 1);
});

test("answers at once from the last read, and reads again behind it when stale or waits when forced", async () => {
  let at = 0;
  let title = "First";
  const changed = [];
  const read = [];
  const { exec, calls } = fakeGh((query) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" } } };
    return { data: { viewer: { login: "dana" }, search: { nodes: [node(1, { title })] } } };
  });
  const list = createPullRequestList({ exec, now: () => at, onChange: (state) => changed.push(state), onRead: (state, answer) => read.push([state, answer]) });
  const only = [projects[0]];
  const searches = () => calls.filter((call) => call.q).length;
  await list.list({ projects: only });
  await until(() => read.length === 1, "the rows handed on after a read");
  assert.equal(read[0][0], "open");
  assert.deepEqual(
    read[0][1].items.map((item) => [item.number, item.projects[0]?.cwd]),
    [[1, projects[0].path]],
    "each row names a folder its PR can be read in",
  );
  await list.list({ projects: only });
  assert.equal(searches(), 1);
  await list.list({ projects: only, force: true });
  assert.equal(searches(), 2);
  at = 31_000;
  title = "Second";
  const seen = changed.length;
  const stale = await list.list({ projects: only });
  assert.equal(stale.items[0].title, "First");
  await until(() => changed.length > seen, "the read behind the answer");
  assert.equal(searches(), 3);
  assert.equal((await list.list({ projects: only })).items[0].title, "Second");
  assert.equal(calls.filter((call) => !call.q && !isStats(call.query)).length, 1, "repositories stay resolved for an hour");
  await list.list({ projects: only, state: "merged" });
  assert.equal(calls.at(-1).q, "repo:acme/web is:pr is:merged sort:updated-desc");
});

test("the last read survives a restart and paints before GitHub answers", async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "pr-list-")), "pull-request-list.json");
  let at = 0;
  const { exec, calls } = fakeGh((query) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" } } };
    return { data: { viewer: { login: "dana" }, search: { nodes: [slim(4)] } } };
  });
  const changed = [];
  const before = createPullRequestList({ exec, now: () => at, file, onChange: (state) => changed.push(state) });
  await before.list({ projects: [projects[0]] });
  await until(() => changed.length === 2, "the sizes");
  before.close();
  const reads = calls.length;

  at = 60_000;
  const after = createPullRequestList({
    exec: async (_command, args) => (args[0] === "auth" ? { stdout: "token\n" } : new Promise(() => {})),
    now: () => at,
    file,
  });
  const painted = await after.list({ projects: [projects[0]] });
  assert.equal(calls.length, reads);
  assert.deepEqual(
    painted.items.map((item) => [item.number, item.additions, item.checks.total]),
    [[4, 40, 9]],
  );
  assert.equal(painted.viewer, "dana");
  after.close();
});

test("the sweep reads again the lists asked for in the last ten minutes and says when one changed", async () => {
  let at = 0;
  let title = "First";
  const changed = [];
  const { exec, calls } = fakeGh((query) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" } } };
    return { data: { viewer: { login: "dana" }, search: { nodes: [node(1, { title })] } } };
  });
  const list = createPullRequestList({ exec, now: () => at, onChange: (state) => changed.push(state) });
  const searches = () => calls.filter((call) => call.q).length;
  await list.list({ projects: [projects[0]] });
  await until(() => changed.length === 2, "the sizes");

  at = 60_000;
  list.sweep();
  await until(() => searches() === 2, "the sweep");
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(changed.length, 2, "nothing changed, so nothing is said");

  title = "Renamed";
  at = 120_000;
  list.sweep();
  await until(() => changed.length === 3, "the change");
  assert.equal((await list.list({ projects: [projects[0]] })).items[0].title, "Renamed");

  at += 10 * 60_000;
  const before = searches();
  list.sweep();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(searches(), before, "a list nobody asked for in ten minutes stops being read");
});

test("a failed search reports gh's words and keeps the other chunks", async () => {
  const many = Array.from({ length: 30 }, (_, index) => ({ path: `/code/p${index}`, name: `p${index}`, origin: `github.com/acme/project-number-${index}` }));
  const { exec, calls } = fakeGh((query, q) => {
    if (isStats(query)) return { data: {} };
    if (query.startsWith("query{"))
      return { data: Object.fromEntries(many.map((_, index) => [`r${index}`, { nameWithOwner: `acme/project-number-${index}` }])) };
    if (q.includes("project-number-0 ")) return Object.assign(new Error("gh failed"), { stderr: "GraphQL: API rate limit exceeded" });
    const number = Number(/number-(\d+)/.exec(q)[1]);
    return { data: { viewer: { login: "dana" }, search: { nodes: [slim(number + 100, { repository: { nameWithOwner: `acme/project-number-${number}` } })] } } };
  });
  const result = await createPullRequestList({ exec }).list({ projects: many });
  const searches = calls.filter((call) => call.q);
  assert.ok(searches.length > 1);
  assert.ok(searches.every((call) => call.q.length <= 256));
  assert.deepEqual(result.errors, ["API rate limit exceeded"]);
  assert.equal(result.items.length, searches.length - 1);
});

test("checks of a PR read failures first with their workflow and times", async () => {
  const { exec, calls } = fakeGh(() => ({
    data: {
      repository: {
        pullRequest: {
          commits: {
            nodes: [
              {
                commit: {
                  statusCheckRollup: {
                    contexts: {
                      nodes: [
                        {
                          kind: "CheckRun",
                          name: "lint",
                          status: "COMPLETED",
                          conclusion: "SUCCESS",
                          detailsUrl: "https://ci/1",
                          startedAt: "2026-11-01T00:00:00Z",
                          completedAt: "2026-11-01T00:01:00Z",
                          checkSuite: { workflowRun: { workflow: { name: "CI" } } },
                        },
                        { kind: "CheckRun", name: "unit", status: "COMPLETED", conclusion: "FAILURE", detailsUrl: null, checkSuite: null },
                        { kind: "StatusContext", context: "deploy", state: "PENDING", targetUrl: "https://deploy", createdAt: "2026-11-01T00:00:00Z" },
                      ],
                    },
                  },
                },
              },
            ],
          },
        },
      },
    },
  }));
  const checks = await createPullRequestList({ exec }).checksOf({ repo: "acme/web", number: 7 });
  assert.deepEqual(
    checks.map((check) => [check.name, check.state, check.workflow]),
    [
      ["unit", "fail", null],
      ["deploy", "running", null],
      ["lint", "pass", "CI"],
    ],
  );
  assert.equal(checks[2].completedAt, "2026-11-01T00:01:00Z");
  assert.ok(calls[0].args.includes("number=7"));
  assert.throws(() => createPullRequestList({ exec }).checksOf({ repo: "acme/web; rm", number: 7 }));
});

test("only github.com origins become repositories", () => {
  assert.deepEqual(githubRepo("github.com/acme/web"), { owner: "acme", name: "web" });
  assert.equal(githubRepo("gitlab.com/acme/web"), null);
  assert.equal(githubRepo('github.com/acme/we"b'), null);
  assert.deepEqual(searchQueries([], "open"), []);
  assert.equal(searchQueries(["a/b"], "closed")[0], "repo:a/b is:pr is:closed is:unmerged sort:updated-desc");
  assert.equal(searchQueries(["a/b"], "all")[0], "repo:a/b is:pr sort:updated-desc");
  assert.deepEqual(toChecks(null), { state: "none", passed: 0, failed: 0, running: 0, skipped: 0, total: 0 });
});

test("an empty checks answer is not kept: a new head commit gets its checks on the next read", async () => {
  let contexts = [];
  const { exec, calls } = fakeGh(() => ({
    data: { repository: { pullRequest: { commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: contexts } } } }] } } } },
  }));
  const list = createPullRequestList({ exec, now: () => 0 });
  assert.deepEqual(await list.checksOf({ repo: "acme/web", number: 7 }), []);
  contexts = [{ kind: "CheckRun", name: "lint", status: "IN_PROGRESS", conclusion: null }];
  assert.equal((await list.checksOf({ repo: "acme/web", number: 7 })).length, 1);
  await list.checksOf({ repo: "acme/web", number: 7 });
  assert.equal(calls.length, 2);
});

test("all open PRs are read across cursors and above GitHub's search result limit", async () => {
  for (const count of [101, 1001]) {
    const { exec, calls } = fakeGh((query, q, args) => {
      if (isStats(query)) return statsAnswer(query);
      if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" } } };
      const last = args.includes("after=next");
      const page = { nodes: [slim(last ? 2 : 1)], pageInfo: { hasNextPage: !last, endCursor: last ? null : "next" } };
      if (q) return { data: { viewer: { login: "dana" }, search: { issueCount: count, ...page } } };
      assert.ok(args.includes("states[]=OPEN"));
      return { data: { repository: { pullRequests: page } } };
    });
    const list = createPullRequestList({ exec });
    const result = await list.list({ projects: [projects[0]] });
    assert.deepEqual(
      result.items.map((item) => item.number),
      [1, 2],
    );
    assert.equal(result.hasMore, undefined);
    const reads = () => calls.filter((call) => call.q || call.query.includes("pullRequests(states")).length;
    assert.equal(reads(), count > 1000 ? 3 : 2);
    await list.list({ projects: [projects[0]], force: true });
    assert.equal(reads(), count > 1000 ? 5 : 4, count > 1000 ? "a repository past the search limit is read directly next time" : "");
  }
});

test("merged PRs read their newest 99 from one search, and the next 99 when asked for more", async () => {
  let at = 0;
  let newest = 0;
  const { exec, calls } = fakeGh((query, q, args) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" } } };
    const page = Number(args.find((arg) => arg.startsWith("after="))?.slice(6) ?? 0);
    const nodes = Array.from({ length: 99 }, (_, index) => {
      const number = newest + page * 99 + index + 1;
      return slim(number, { state: "MERGED", updatedAt: minutes(number > 1000 ? 10_000 - number : 5000 - number) });
    });
    return { data: { viewer: { login: "dana" }, search: { issueCount: 900, nodes, pageInfo: { hasNextPage: page < 9, endCursor: String(page + 1) } } } };
  });
  const list = createPullRequestList({ exec, now: () => at });
  const only = [projects[0]];
  const first = await list.list({ projects: only, state: "merged" });
  assert.equal(first.items.length, 99);
  assert.equal(first.hasMore, true);
  const more = await list.list({ projects: only, state: "merged", more: true });
  assert.equal(more.items.length, 198);
  assert.equal(calls.findLast((call) => call.q).args.includes("after=1"), true);

  const todayList = createPullRequestList({ exec, now: () => at });
  const today = await todayList.list({ projects: only, state: "merged", updatedSince: Date.parse(minutes(4800)) });
  assert.equal(today.items.length, 297, "Today reads past the second page and stops once updates predate midnight");
  todayList.close();

  newest = 1000;
  at = 31_000;
  await list.list({ projects: only, state: "merged", force: true });
  const kept = await list.list({ projects: only, state: "merged" });
  assert.equal(kept.items.length, 297, "a new first page keeps the older pages already read");
  await list.list({ projects: only, state: "merged", more: true });
  assert.equal(calls.findLast((call) => call.q).args.includes("after=2"), true, "and goes on from where they stopped");
});

const minutes = (count) => new Date(Date.UTC(2026, 10, 1) + count * 60_000).toISOString();

test("a merged count needs every configured GitHub origin, including ones missing from a partial lookup", async () => {
  const { exec } = fakeGh((query, q) => {
    if (isStats(query)) return statsAnswer(query);
    if (!q) {
      const data = query.includes('name:"web-old"') ? { r0: { nameWithOwner: "acme/web" } } : {};
      return Object.assign(new Error("gh: unknown repository"), { stdout: JSON.stringify({ data }) });
    }
    return { data: { viewer: { login: "dana" }, search: { nodes: [slim(1, { state: "MERGED" })] } } };
  });
  const updatedSince = Date.parse(minutes(0));
  for (const [selected, expected, count] of [
    [projects, null, 1],
    [[projects[2]], null, 0],
    [[projects[0], projects[1], ...projects.slice(3)], updatedSince, 1],
    [projects.slice(3), updatedSince, 0],
  ]) {
    const list = createPullRequestList({ exec });
    const read = () => list.list({ projects: selected, state: "merged", updatedSince });
    const first = await read();
    assert.equal(first.items.length, count);
    assert.equal(first.coveredSince, expected);
    assert.equal((await read()).coveredSince, expected);
    list.close();
  }
});

test("Today waits for stale merged rows and never certifies a quiet failure", async () => {
  let at = 0;
  let newest = 1;
  const { exec } = fakeGh((query, q) => {
    if (isStats(query)) return statsAnswer(query);
    if (!q) return { data: { r0: { nameWithOwner: "acme/web" } } };
    if (!newest) return badGateway();
    return { data: { viewer: { login: "dana" }, search: { nodes: [slim(newest, { state: "MERGED", updatedAt: minutes(newest) })] } } };
  });
  const list = createPullRequestList({ exec, now: () => at, retry: noWait });
  const options = { projects: [projects[0]], state: "merged" };
  const updatedSince = Date.parse(minutes(0));
  const today = () => list.list({ ...options, updatedSince });
  await list.list(options);
  at = 31_000;
  newest = 2;
  assert.ok((await today()).items.some(({ number }) => number === 2));
  newest = 0;
  const quiet = await list.list({ ...options, force: true });
  assert.deepEqual(quiet.errors, []);
  assert.ok(quiet.items.length);
  assert.equal((await today()).coveredSince, null);
  newest = 3;
  const recovered = await today();
  assert.equal(recovered.coveredSince, updatedSince);
  assert.ok(recovered.items.some(({ number }) => number === 3));
  list.close();
});

test("quiet open PR failures notify subscribers once and recover with identical rows", async () => {
  let down = false;
  const { exec } = fakeGh((query, q) => {
    if (isStats(query)) return { data: {} };
    if (!q) return { data: { r0: { nameWithOwner: "acme/web" } } };
    if (down) return badGateway();
    return { data: { viewer: { login: "dana" }, search: { nodes: [slim(1)] } } };
  });
  const changes = [];
  const list = createPullRequestList({ exec, retry: noWait, onChange: (state) => changes.push(state) });
  const read = () => list.list({ projects: [projects[0]], force: true });
  const first = await read();
  changes.length = 0;
  down = true;
  const quiet = await read();
  assert.deepEqual(quiet.errors, []);
  assert.deepEqual(quiet.items, first.items);
  assert.equal(quiet.refreshFailed, true);
  await read();
  assert.deepEqual(changes, ["open"]);
  down = false;
  assert.ok(!(await read()).refreshFailed);
  assert.deepEqual(changes, ["open", "open"]);
  list.close();
});

test("concurrent merged windows share each continuation and stop at their own cutoffs", async () => {
  const { exec, calls } = fakeGh((query, q, args) => {
    if (isStats(query)) return statsAnswer(query);
    if (!q) return { data: { r0: { nameWithOwner: "acme/web" } } };
    const page = Number(args.find((arg) => arg.startsWith("after="))?.slice(6) ?? 0);
    const nodes = [slim(page + 1, { state: "MERGED", updatedAt: minutes(10 - page * 5) })];
    return { data: { search: { nodes, pageInfo: { hasNextPage: page < 2, endCursor: String(page + 1) } } } };
  });
  const list = createPullRequestList({ exec });
  const options = { projects: [projects[0]], state: "merged" };
  await list.list(options);
  const cutoffs = [8, 8, 2].map((n) => Date.parse(minutes(n)));
  const windows = await Promise.all(cutoffs.map((updatedSince) => list.list({ ...options, updatedSince })));
  assert.deepEqual(
    windows.map((result) => result.coveredSince),
    cutoffs,
  );
  assert.equal(calls.filter((call) => call.args.includes("after=1")).length, 1);
  assert.equal(calls.filter((call) => call.args.includes("after=2")).length, 1);
  assert.equal(windows[2].pages, 3);
  list.close();
});

test("a Today read notifies other merged lists only when pagination changes rows", async () => {
  const { exec } = fakeGh((query, q, args) => {
    if (isStats(query)) return { data: {} };
    if (!q) return { data: { r0: { nameWithOwner: "acme/web" } } };
    const first = !args.includes("after=next");
    const nodes = [slim(first ? 1 : 2, { state: "MERGED", updatedAt: minutes(first ? 10 : -1) })];
    return { data: { viewer: { login: "dana" }, search: { nodes, pageInfo: { hasNextPage: first, endCursor: "next" } } } };
  });
  const changes = [];
  const list = createPullRequestList({ exec, onChange: (state) => changes.push(state) });
  const options = { projects: [projects[0]], state: "merged" };
  await list.list(options);
  changes.length = 0;
  const today = () => list.list({ ...options, updatedSince: Date.parse(minutes(0)) });
  assert.equal((await today()).items.length, 2);
  assert.deepEqual(changes, ["merged"]);
  await today();
  assert.deepEqual(changes, ["merged"]);
  list.close();
});

test("Today pages from the refreshed first page even with retained history and a failed continuation", async () => {
  let today = false;
  let fail = false;
  const { exec } = fakeGh((query, q, args) => {
    if (isStats(query)) return statsAnswer(query);
    if (!q) return { data: { r0: { nameWithOwner: "acme/web" } } };
    const page = Number(args.find((arg) => arg.startsWith("after="))?.slice(6) ?? 0);
    if (fail && page === 1) return new Error("gh: unavailable");
    const nodes = Array.from({ length: 99 }, (_, index) => {
      const n = page * 99 + index;
      return slim((today ? 1000 : 0) + n, { state: "MERGED", updatedAt: minutes((today ? 120 : -1) - n) });
    });
    return { data: { viewer: { login: "dana" }, search: { nodes, pageInfo: { hasNextPage: true, endCursor: String(page + 1) } } } };
  });
  for (const more of [false, true]) {
    today = false;
    const list = createPullRequestList({ exec, retry: noWait });
    const options = { projects: [projects[0]], state: "merged" };
    await list.list(options);
    if (more) await list.list({ ...options, more });
    today = true;
    fail = true;
    const updatedSince = Date.parse(minutes(1));
    const partial = await list.list({ ...options, updatedSince, force: true });
    assert.equal(partial.coveredSince, null);
    fail = false;
    const result = await list.list({ ...options, updatedSince });
    assert.equal(result.coveredSince, updatedSince);
    assert.equal(result.items.filter((row) => Date.parse(row.updatedAt) >= updatedSince).length, 120);
    list.close();
  }
});

test("merged PRs past GitHub's 1000 search results page through each repository instead", async () => {
  const { exec, calls } = fakeGh((query, q, args) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" } } };
    const page = Number(args.find((arg) => arg.startsWith("after="))?.slice(6) ?? 0);
    const nodes = Array.from({ length: 99 }, (_, index) => slim(page * 99 + index + 1, { state: "MERGED" }));
    const connection = { nodes, pageInfo: { hasNextPage: true, endCursor: String(page + 1) } };
    if (q) return { data: { viewer: { login: "dana" }, search: { issueCount: 5000, ...connection } } };
    assert.ok(args.includes("states[]=MERGED"));
    return { data: { repository: { pullRequests: connection } } };
  });
  const list = createPullRequestList({ exec });
  const only = [projects[0]];
  assert.equal((await list.list({ projects: only, state: "merged" })).items.length, 99);
  for (let page = 0; page < 11; page++) await list.list({ projects: only, state: "merged", more: true });
  assert.equal((await list.list({ projects: only, state: "merged" })).items.length, 1188);
  assert.equal(calls.filter((call) => call.q).length, 1, "the search only says how many there are");
});

test("a repository that fails past the search limit keeps the others' PRs, and a failed page is not progress", async () => {
  let pageFails = false;
  const { exec: answer } = fakeGh((query, q, args) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" }, r1: { nameWithOwner: "acme/api" } } };
    const connection = { nodes: [slim(1, { state: "MERGED" })], pageInfo: { hasNextPage: true, endCursor: "1" } };
    if (q) return { data: { viewer: { login: "dana" }, search: { issueCount: 5000, ...connection } } };
    if (args.includes("name=api")) return new Error("gh: Something went wrong");
    if (pageFails && args.includes("after=1")) return new Error("gh: Something went wrong");
    return { data: { repository: { pullRequests: connection } } };
  });
  const exec = async (command, args, options) => {
    if (args.includes("name=web")) await new Promise((resolve) => setTimeout(resolve, 20));
    return answer(command, args, options);
  };
  const list = createPullRequestList({ exec, retry: noWait });
  const two = [
    { path: "/web", name: "web", origin: "github.com/acme/web" },
    { path: "/api", name: "api", origin: "github.com/acme/api" },
  ];
  const first = await list.list({ projects: two, state: "merged" });
  assert.deepEqual(
    first.items.map((item) => item.number),
    [1],
  );
  assert.equal(first.errors.length, 1);
  pageFails = true;
  const failed = await list.list({ projects: two, state: "merged", more: true });
  assert.equal(failed.pages, first.pages, "a page GitHub failed doesn't count as getting further");
  pageFails = false;
  assert.ok((await list.list({ projects: two, state: "merged", more: true })).pages > first.pages);
});

test("a closed PR reopened leaves the Closed list, and older pages stay", async () => {
  let reopened = false;
  let at = 0;
  const { exec } = fakeGh((query, q, args) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" } } };
    const page = Number(args.find((arg) => arg.startsWith("after="))?.slice(6) ?? 0);
    const numbers = page ? [3] : reopened ? [2] : [1, 2];
    const nodes = numbers.map((number) => slim(number, { state: "CLOSED", updatedAt: minutes(100 - number) }));
    return { data: { viewer: { login: "dana" }, search: { issueCount: 3, nodes, pageInfo: { hasNextPage: !page, endCursor: "1" } } } };
  });
  const list = createPullRequestList({ exec, now: () => at });
  const only = [projects[0]];
  await list.list({ projects: only, state: "closed" });
  await list.list({ projects: only, state: "closed", more: true });
  reopened = true;
  at = 31_000;
  const after = await list.list({ projects: only, state: "closed", force: true });
  assert.deepEqual(after.items.map((item) => item.number).toSorted(), [2, 3]);
});

test("open PRs read before a later page failed are kept, and read again behind them", async () => {
  let failing = true;
  const { exec, calls } = fakeGh((query, q, args) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" } } };
    const last = args.includes("after=next");
    if (last && failing) return new Error("gh: Something went wrong");
    const page = { nodes: [slim(last ? 2 : 1)], pageInfo: { hasNextPage: !last, endCursor: last ? null : "next" } };
    return { data: { viewer: { login: "dana" }, search: { issueCount: 2, ...page } } };
  });
  const list = createPullRequestList({ exec, retry: noWait });
  const first = await list.list({ projects: [projects[0]] });
  assert.deepEqual(
    first.items.map((item) => item.number),
    [1],
  );
  assert.equal(first.errors.length, 1);
  assert.equal(first.viewer, "dana");
  assert.equal(first.items[0].reviewRequested, true, "the viewer read with the first page still marks their PRs");
  failing = false;
  const searches = calls.filter((call) => call.q).length;
  await list.list({ projects: [projects[0]] });
  await until(() => calls.filter((call) => call.q).length > searches + 1, "the read behind an incomplete list");
});

test("a read started under one GitHub sign-in never lands after gh signs in as someone else", async () => {
  let token = "one";
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const { exec: answer } = fakeGh((query) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" } } };
    return {
      data: {
        viewer: { login: token === "one" ? "dana" : "eve" },
        search: { issueCount: 1, nodes: [slim(token === "one" ? 1 : 2)], pageInfo: { hasNextPage: false } },
      },
    };
  });
  let first = true;
  const exec = async (command, args, options) => {
    if (args[0] === "auth") return { stdout: `${token}\n` };
    if (first && args.some((arg) => arg.startsWith("q="))) {
      first = false;
      const result = await answer(command, args, options);
      await held;
      return result;
    }
    return answer(command, args, options);
  };
  const changes = [];
  const list = createPullRequestList({ exec, now: () => 0, onChange: (state) => changes.push(state), signature: () => token });
  const late = list.list({ projects: [projects[0]] });
  await until(() => !first, "the first search");
  token = "two";
  const fresh = await list.list({ projects: [projects[0]] });
  release();
  assert.deepEqual(
    fresh.items.map((item) => item.number),
    [2],
  );
  assert.deepEqual(
    (await late).items.map((item) => item.number),
    [2],
    "the late answer reads again as the new sign-in",
  );
  assert.deepEqual(
    (await list.list({ projects: [projects[0]] })).items.map((item) => item.number),
    [2],
  );
});

test("a closed list writes nothing a read still running brings back", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-list-close-"));
  const file = path.join(dir, "pull-requests.json");
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const { exec: answer } = fakeGh((query) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" } } };
    return { data: { viewer: { login: "dana" }, search: { issueCount: 1, nodes: [slim(1)], pageInfo: { hasNextPage: false } } } };
  });
  const exec = async (command, args, options) => {
    if (args.some((arg) => arg.startsWith("q="))) await held;
    return answer(command, args, options);
  };
  const changed = [];
  const list = createPullRequestList({ exec, file, onChange: (state) => changed.push(state) });
  const reading = list.list({ projects: [projects[0]] });
  list.close();
  release();
  await assert.rejects(reading);
  assert.deepEqual(changed, []);
  assert.ok(!fs.existsSync(file) || JSON.parse(fs.readFileSync(file, "utf8")).lists.length === 0, "only what landed before closing is saved");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a broken saved list starts empty instead of failing", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pr-list-broken-"));
  const file = path.join(dir, "pull-requests.json");
  fs.writeFileSync(file, JSON.stringify({ v: 2, lists: [["open", {}]] }));
  const list = createPullRequestList({ exec: async () => new Promise(() => {}), file });
  list.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const badGateway = () =>
  Object.assign(new Error("Command failed: gh api graphql"), { code: 1, stderr: "gh: HTTP 502\n", stdout: "<!DOCTYPE html><title>Unicorn! · GitHub</title>" });
const noWait = { sleep: async () => {} };

test("a page asked for while the list is read again lands in the new read", async () => {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const { exec: answer } = fakeGh((query, q, args) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" } } };
    const page = Number(args.find((arg) => arg.startsWith("after="))?.slice(6) ?? 0);
    const nodes = Array.from({ length: 99 }, (_, index) => slim(page * 99 + index + 1, { state: "MERGED" }));
    return { data: { viewer: { login: "dana" }, search: { issueCount: 900, nodes, pageInfo: { hasNextPage: true, endCursor: String(page + 1) } } } };
  });
  const exec = async (command, args, options) => {
    if (args.includes("after=1")) await held;
    return answer(command, args, options);
  };
  let at = 0;
  const list = createPullRequestList({ exec, now: () => at });
  const only = [projects[0]];
  await list.list({ projects: only, state: "merged" });
  const scrolled = list.list({ projects: only, state: "merged", more: true });
  at = 31_000;
  await list.list({ projects: only, state: "merged", force: true });
  release();
  assert.equal((await scrolled).items.length, 198);
  assert.equal((await list.list({ projects: only, state: "merged" })).items.length, 198, "the page is kept by the read that replaced it");
});

test("an older pagination failure leaves a refreshed merged window available", async () => {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let fresh = false;
  const { exec: answer } = fakeGh((query, q) => {
    if (isStats(query)) return statsAnswer(query);
    if (!q) return { data: { r0: { nameWithOwner: "acme/web" } } };
    const nodes = [slim(fresh ? 2 : 1, { state: "MERGED", updatedAt: minutes(2) })];
    return { data: { viewer: { login: "dana" }, search: { nodes, pageInfo: { hasNextPage: !fresh, endCursor: "old" } } } };
  });
  const exec = async (command, args, options) => {
    if (args.includes("after=old")) {
      started.resolve();
      await release.promise;
      throw new Error("gh: old page failed");
    }
    return answer(command, args, options);
  };
  const list = createPullRequestList({ exec, now: () => Date.parse(minutes(3)), retry: noWait });
  const options = { projects: [projects[0]], state: "merged" };
  await list.list(options);
  const older = list.list({ ...options, more: true });
  await started.promise;
  fresh = true;
  await list.list({ ...options, force: true });
  release.resolve();
  assert.deepEqual((await older).errors, []);
  const updatedSince = Date.parse(minutes(1));
  const today = await list.list({ ...options, updatedSince });
  assert.deepEqual(today.errors, []);
  assert.equal(today.coveredSince, updatedSince);
  list.close();
});

test("an older page landing after refresh cannot skip the fresh merged window", async () => {
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let fresh = false;
  const { exec: answer } = fakeGh((query, q, args) => {
    if (isStats(query)) return statsAnswer(query);
    if (!q) return { data: { r0: { nameWithOwner: "acme/web" } } };
    const after = args.find((arg) => arg.startsWith("after="));
    const number = after === "after=old" ? 1 : after === "after=new" ? 3 : fresh ? 4 : 2;
    const nodes = [slim(number, { state: "MERGED", updatedAt: minutes(number - 2) })];
    const pageInfo = { hasNextPage: !after, endCursor: fresh ? "new" : "old" };
    return { data: { viewer: { login: "dana" }, search: { nodes, pageInfo } } };
  });
  const exec = async (command, args, options) => {
    if (args.includes("after=old")) {
      started.resolve();
      await release.promise;
    }
    return answer(command, args, options);
  };
  const list = createPullRequestList({ exec, now: () => Date.parse(minutes(3)) });
  const options = { projects: [projects[0]], state: "merged" };
  await list.list(options);
  const older = list.list({ ...options, more: true });
  await started.promise;
  fresh = true;
  await list.list({ ...options, force: true });
  release.resolve();
  await older;
  const updatedSince = Date.parse(minutes(1));
  const today = await list.list({ ...options, updatedSince });
  assert.equal(today.coveredSince, updatedSince);
  assert.ok(today.items.some(({ number }) => number === 3));
  list.close();
});

test("lists read under one GitHub sign-in are dropped when gh signs in as someone else", async () => {
  let token = "one";
  let viewer = "dana";
  const { exec: answer, calls } = fakeGh((query) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" } } };
    return { data: { viewer: { login: viewer }, search: { issueCount: 1, nodes: [slim(1)], pageInfo: { hasNextPage: false } } } };
  });
  const exec = async (command, args, options) => (args[0] === "auth" ? { stdout: `${token}\n` } : answer(command, args, options));
  let at = 0;
  const list = createPullRequestList({ exec, now: () => at });
  assert.equal((await list.list({ projects: [projects[0]] })).viewer, "dana");
  const reads = calls.filter((call) => call.q).length;
  token = "two";
  viewer = "eve";
  at = 31_000;
  const switched = await list.list({ projects: [projects[0]] });
  assert.equal(switched.viewer, "eve", "nothing read as dana answers for eve");
  assert.equal(calls.filter((call) => call.q).length, reads + 1);
});

test("GitHub's 5xx asks again with half the page, then keeps the last rows quietly for five minutes", async () => {
  let at = 0;
  let down = () => false;
  const { exec, calls } = fakeGh((query, q, args) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return { data: { r0: { nameWithOwner: "acme/web" } } };
    if (down(args)) return badGateway();
    return { data: { viewer: { login: "dana" }, search: { nodes: [slim(1)] } } };
  });
  const list = createPullRequestList({ exec, now: () => at, retry: noWait });
  const only = [projects[0]];
  const pages = () => calls.filter((call) => call.q).map((call) => call.args.find((arg) => arg.startsWith("first=")));

  down = (args) => args.includes("first=99");
  const retried = await list.list({ projects: only });
  assert.deepEqual(pages(), ["first=99", "first=49"]);
  assert.deepEqual(retried.errors, []);
  assert.deepEqual(
    retried.items.map((item) => item.number),
    [1],
  );

  down = () => true;
  at = 61_000;
  const quiet = await list.list({ projects: only, force: true });
  assert.deepEqual(pages().slice(2), ["first=99", "first=49", "first=24"]);
  assert.deepEqual(quiet.errors, []);
  assert.equal(quiet.viewer, "dana");
  assert.deepEqual(
    quiet.items.map((item) => item.number),
    [1],
  );

  at = 6 * 60_000;
  const noted = await list.list({ projects: only, force: true });
  assert.deepEqual(noted.errors, ["GitHub didn't answer in time (HTTP 502). Showing the last pull requests loaded."]);
  assert.equal(noted.items.length, 1);

  const fresh = await createPullRequestList({ exec, now: () => at, retry: noWait }).list({ projects: only });
  assert.deepEqual(fresh.errors, ["GitHub didn't answer in time (HTTP 502). Try again in a moment."]);
  assert.deepEqual(fresh.items, []);
});

test("a 5xx resolving repositories keeps last hour's names, and says GitHub timed out when there are none", async () => {
  let at = 0;
  let down = false;
  const { exec, calls } = fakeGh((query) => {
    if (isStats(query)) return statsAnswer(query);
    if (query.startsWith("query{")) return down ? badGateway() : { data: { r0: { nameWithOwner: "acme/web" } } };
    return { data: { viewer: { login: "dana" }, search: { nodes: [node(1)] } } };
  });
  const list = createPullRequestList({ exec, now: () => at, retry: noWait });
  await list.list({ projects: [projects[0]] });
  down = true;
  at = 2 * 60 * 60_000;
  const stale = await list.list({ projects: [projects[0]], force: true });
  assert.deepEqual(stale.repos, ["acme/web"]);
  assert.equal(calls.findLast((call) => call.q).q, "repo:acme/web is:pr is:open sort:updated-desc");
  await assert.rejects(createPullRequestList({ exec, retry: noWait }).list({ projects: [projects[0]] }), {
    message: "GitHub didn't answer in time (HTTP 502). Try again in a moment.",
  });
});
