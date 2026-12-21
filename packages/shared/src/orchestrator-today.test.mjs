import assert from "node:assert/strict";
import test from "node:test";
import {
  todayActivity,
  todayDestination,
  todayLoading,
  todayIsClear,
  nextRunText,
  todayActionKey,
  readTodayLinear,
  readTodayPullRequests,
  todayFeed,
  todayAgo,
  todayAsk,
  todayGithub,
  todaySections,
} from "./orchestrator-today.mjs";

const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const NOW = at(15, 10);
const MILAGRE = { path: "/p/milagre", name: "milagre", cwd: "/p/milagre" };
const GYM = { path: "/p/happiergym", name: "happiergym", cwd: "/p/happiergym" };

const pr = (number, fields = {}) => ({
  url: `https://github.com/the-ptf/milagre/pull/${number}`,
  repo: "the-ptf/milagre",
  number,
  title: `fix: pull request ${number}`,
  state: "OPEN",
  isDraft: false,
  author: { login: "victor", avatarUrl: null },
  updatedAt: new Date(at(15, 8)).toISOString(),
  mergedAt: null,
  headRefOid: `${"a".repeat(39)}${(number % 10).toString(16)}`,
  mergeable: "MERGEABLE",
  reviewDecision: null,
  reviewRequested: false,
  authored: true,
  checks: { state: "pass", passed: 3, failed: 0, running: 0, skipped: 0, total: 3 },
  projects: [MILAGRE],
  ...fields,
});

const task = (id, fields = {}) => ({ id, title: `Task ${id}`, projectPath: GYM.path, column: "running", kind: "chat", ask: null, ...fields });

test("Needs you leads with what stops Angelo, then the owner's PRs", () => {
  const today = todaySections({
    now: NOW,
    tasks: [
      task("t1", {
        title: "Export workouts to Strava",
        column: "needs",
        since: at(15, 9, 48),
        ask: { kind: "approval", chatId: "/p/happiergym#4", requestId: "r1", text: "Allow npm publish --dry-run?", whole: true },
      }),
      task("t3", { title: "Localize the interface", column: "needs", kind: "held", since: at(15, 9, 49) }),
      task("t2", { title: "Where does it go?", column: "needs", kind: "pick-project", projectPath: null, since: at(15, 9, 50) }),
    ],
    pullRequests: [
      pr(1702, { title: "fix(auth): stop the passkey sheet flashing", reviewDecision: "APPROVED" }),
      pr(1688, { reviewDecision: "CHANGES_REQUESTED" }),
      pr(1690, { mergeable: "CONFLICTING" }),
      pr(1691, { checks: { state: "fail", passed: 1, failed: 1, running: 0, skipped: 0, total: 2 } }),
      pr(1692, { isDraft: true, reviewDecision: "APPROVED" }),
      pr(1693, { authored: false, reviewDecision: "APPROVED" }),
      pr(1694),
    ],
  });
  assert.deepEqual(
    today.needs.map((item) => [item.title, item.meta, item.action.kind, item.action.label]),
    [
      ["Allow npm publish --dry-run?", "Export workouts to Strava · waiting 12 min", "allow", "Allow"],
      ["Localize the interface", "Ready to start · 11 min", "start", "Start now"],
      ["Pick a Project for “Where does it go?”", "Angelo isn't sure where it goes", "open-task", "Pick"],
      ["Stop the passkey sheet flashing", "#1702 · checks passed", "merge", "Merge"],
      ["Pull request 1688", "#1688 · changes requested", "open-pr", "Open"],
      ["Pull request 1690", "#1690 · has conflicts", "open-pr", "Open"],
      ["Pull request 1691", "#1691 · checks failing", "open-pr", "Open"],
      ["Pull request 1694", "#1694 · checks passed", "merge", "Merge"],
    ],
  );
  assert.deepEqual(today.needs[0].action, { kind: "allow", label: "Allow", chatId: "/p/happiergym#4", requestId: "r1", taskId: "t1" });
  assert.deepEqual(today.needs[3].action, { kind: "merge", label: "Merge", url: pr(1702).url, number: 1702, cwd: "/p/milagre", head: pr(1702).headRefOid });
});

test("Merge carries the head commit the row showed; a PR without one opens instead", () => {
  const [merge] = todaySections({ now: NOW, pullRequests: [pr(1)] }).needs;
  assert.equal(merge.action.head, pr(1).headRefOid);
  for (const headRefOid of ["", undefined]) {
    const [item] = todaySections({ now: NOW, pullRequests: [pr(1, { headRefOid })] }).needs;
    assert.deepEqual([item.action.kind, item.action.label, "head" in item.action], ["open-pr", "Open", false]);
  }
});

test("only an enabled Angelo watch takes a PR out of Needs you, and the same watch lists it under Angelo is on it", () => {
  const target = pr(1);
  const watch = (fields) => ({ id: "w", name: "Watch #1", trigger: { kind: "pull-request", url: target.url, number: 1 }, target: { kind: "chat" }, ...fields });
  const sections = (fields) => {
    const today = todaySections({ now: NOW, pullRequests: [target], routines: [watch(fields)] });
    return [today.needs.length, today.working.length];
  };
  assert.deepEqual(sections({ angelo: true, enabled: true }), [0, 1]);
  assert.deepEqual(sections({ angelo: true, enabled: false }), [1, 0]);
  assert.deepEqual(sections({ enabled: true }), [1, 0]);
  assert.deepEqual(sections({ angelo: true, completedAt: at(14, 9) }), [1, 0]);
});

test("a Linear row is keyed by its URL, as identifiers repeat across workspaces", () => {
  const issue = (workspace) => ({ key: "MAG-1", title: "Same key", url: `https://linear.app/${workspace}/issue/MAG-1` });
  const keys = todaySections({ now: NOW, linear: [issue("a"), issue("b")] }).queue.map((item) => item.key);
  assert.deepEqual(keys, ["linear:https://linear.app/a/issue/MAG-1", "linear:https://linear.app/b/issue/MAG-1"]);
});

test("a PR no one has to review is ready once its checks passed, and only then", () => {
  const none = { state: "none", passed: 0, failed: 0, running: 0, skipped: 0, total: 0 };
  const running = { state: "running", passed: 1, failed: 0, running: 2, skipped: 0, total: 3 };
  const needs = (fields) => todaySections({ now: NOW, pullRequests: [pr(1, fields)] }).needs.map((item) => [item.action.kind, item.meta]);
  assert.deepEqual(needs({}), [["merge", "#1 · checks passed"]]);
  assert.deepEqual(needs({ checks: none }), []);
  assert.deepEqual(needs({ checks: running }), []);
  assert.deepEqual(needs({ reviewDecision: "REVIEW_REQUIRED" }), []);
  assert.deepEqual(needs({ mergeable: "UNKNOWN" }), []);
  assert.deepEqual(needs({ checks: none, reviewDecision: "APPROVED" }), [["merge", "#1 · approved"]]);
  assert.deepEqual(needs({ checks: running, reviewDecision: "APPROVED" }), []);
});

test("Today offers Allow only for a command its row shows whole; anything else opens the request", () => {
  const need = (request) => {
    const ask = todayAsk({ kind: "approval", request: { requestId: "r1", kind: "command", title: "Run this command?", ...request } }, "/p#1");
    const [item] = todaySections({ now: NOW, tasks: [task("t1", { column: "needs", ask, since: NOW })] }).needs;
    return [item.title, item.action.kind, item.action.label];
  };
  const long = `git push origin ${"a".repeat(65)}`;
  assert.deepEqual(need({ command: "npm test\n" }), ["Allow npm test?", "allow", "Allow"]);
  assert.deepEqual(need({ command: long.slice(0, 80) }), [`Allow ${long.slice(0, 80)}?`, "allow", "Allow"]);
  assert.deepEqual(need({ command: long }), [`Allow ${long.slice(0, 80)}…?`, "answer", "Review"]);
  assert.deepEqual(need({ command: "npm test\nrm -rf ~/Documents" }), ["Allow npm test…?", "answer", "Review"]);
  for (const hidden of ["npm test\rrm -rf ~", "npm test \u202e~ fr- mr", "npm\u200b test", "npm test\u2028rm -rf ~"])
    assert.equal(need({ command: hidden })[1], "answer", JSON.stringify(hidden));
  assert.deepEqual(need({ title: "Allow network access to npmjs.org?", command: "npm test" }), ["Allow network access to npmjs.org?", "answer", "Review"]);
  assert.deepEqual(need({ kind: "edit", title: "Edit .env?" }), ["Edit .env?", "answer", "Review"]);
  assert.deepEqual(need({ command: "" }), ["Run this command?", "answer", "Review"]);
});

test("Your queue holds assigned issues, urgent first, and review requests; an issue given to Angelo leaves it", () => {
  const linear = [
    { key: "MAG-220", title: "Tidy the settings copy", url: "https://linear.app/x/issue/MAG-220", priority: 3 },
    { key: "MAG-219", title: "Apple Watch shows an old streak", url: "https://linear.app/x/issue/MAG-219", priority: 1 },
    { key: "MAG-221", title: "Already Angelo's", url: "https://linear.app/x/issue/MAG-221" },
  ];
  const github = [
    {
      projectPath: MILAGRE.path,
      projectName: "milagre",
      number: 1660,
      title: "Glasses mode crashes on tap",
      url: "https://github.com/the-ptf/milagre/issues/1660",
    },
  ];
  const today = todaySections({
    now: NOW,
    linear,
    github,
    pullRequests: [pr(1699, { authored: false, reviewRequested: true, author: { login: "jefo3", avatarUrl: null }, title: "feat: docs search" })],
    requests: ["Work on Linear issue MAG-221: Already Angelo's\nhttps://linear.app/x/issue/MAG-221"],
  });
  assert.deepEqual(
    today.queue.map((item) => [item.title, item.meta, item.tag ?? null, item.action.label]),
    [
      ["Apple Watch shows an old streak", "MAG-219 · Linear", "Urgent", "Give to Angelo"],
      ["Tidy the settings copy", "MAG-220 · Linear", null, "Give to Angelo"],
      ["Glasses mode crashes on tap", "#1660 · GitHub", null, "Give to Angelo"],
      ["Docs search", "#1699 · from jefo3", null, "Review"],
    ],
  );
  assert.equal(today.queue[0].action.prompt, "Work on Linear issue MAG-219: Apple Watch shows an old streak\nhttps://linear.app/x/issue/MAG-219");
  assert.equal(today.queue[2].action.prompt, "In milagre, fix GitHub issue #1660: Glasses mode crashes on tap\nhttps://github.com/the-ptf/milagre/issues/1660");
});

test("only an issue's own link takes it out of Your queue", () => {
  const issue = (number) => ({
    projectPath: MILAGRE.path,
    projectName: "milagre",
    number,
    title: `Issue ${number}`,
    url: `https://github.com/a/b/issues/${number}`,
  });
  const left = (request) => todaySections({ now: NOW, github: [issue(9), issue(96)], requests: [request] }).queue.map((item) => item.title);
  assert.deepEqual(left("Fix https://github.com/a/b/issues/96"), ["Issue 9"]);
  assert.deepEqual(left("Fix https://github.com/a/b/issues/9, then stop."), ["Issue 96"]);
  assert.deepEqual(left("https://github.com/a/b/issues/96 and (https://github.com/a/b/issues/9)"), []);
});

test("assigned Linear issues come from every workspace, open ones only, and a workspace that can't be read is left out", async () => {
  const issue = (key, type, priority) => ({ key, title: key, url: `https://linear.app/${key}`, priority, state: { type } });
  const workspaces = [{ id: "one" }, { id: "two" }, { id: "three" }];
  const lists = {
    one: { today: true, workspace: "one", workspaces, issues: [issue("A-1", "started", 1), issue("A-2", "completed", 2)] },
    two: { today: true, workspace: "two", workspaces, issues: [issue("B-1", "unstarted", 0), issue("B-2", "canceled", 1)] },
  };
  const asked = [];
  const read = async (workspace) => {
    asked.push(workspace);
    if (workspace === "three") throw new Error("signed out");
    return lists[workspace ?? "one"];
  };
  const partial = await readTodayLinear(read);
  assert.equal(partial.complete, false);
  assert.deepEqual(partial.items, [
    { key: "A-1", title: "A-1", url: "https://linear.app/A-1", priority: 1 },
    { key: "B-1", title: "B-1", url: "https://linear.app/B-1" },
  ]);
  assert.deepEqual(asked, [undefined, "two", "three"]);
  assert.deepEqual(await readTodayLinear(async () => ({ error: "Linear is off", notConnected: true })), { items: [], complete: true });
  const complete = await readTodayLinear((id) => ({ ...lists[id ?? "one"], workspaces: workspaces.slice(0, 2) }));
  assert.equal(complete.complete, true);
  assert.deepEqual(complete.items, partial.items);
  assert.equal((await readTodayLinear(() => ({ issues: [] }))).complete, false, "an older host has no coverage marker");
  const unavailable = await readTodayLinear((id) => (id ? null : lists.one));
  const mismatched = await readTodayLinear(() => lists.one);
  for (const result of [unavailable, mismatched]) {
    assert.deepEqual(todayFeed({ items: [], complete: true }, result), { items: [], complete: false });
    const current = todayFeed(complete, result);
    assert.equal(current.complete, false);
    assert.deepEqual(
      current.items.map(({ key }) => key),
      ["A-1"],
    );
  }
  const firstFailed = await readTodayLinear((workspace) =>
    workspace ? lists[workspace] : { error: "continuation failed", workspace: "one", workspaces: workspaces.slice(0, 2) },
  );
  assert.equal(firstFailed.complete, false);
  assert.deepEqual(
    todayFeed(complete, firstFailed).items.map(({ key }) => key),
    ["B-1"],
  );
  lists.one = { error: "Linear access was revoked", notConnected: true, workspace: "one", workspaces };
  assert.deepEqual(
    (await readTodayLinear(read)).items.map(({ key }) => key),
    ["B-1"],
    "a revoked workspace doesn't hide the others",
  );
  assert.deepEqual(await readTodayLinear(async () => ({ error: "Linear didn't answer" })), null);
  assert.deepEqual(await readTodayLinear(() => null), null);
});

test("a Project's assigned GitHub issues keep the open ones, and a failed read gives none", () => {
  const issues = [
    { number: 4, title: "Bug", url: "g4", state: "open" },
    { number: 5, title: "Fixed", url: "g5", state: "closed" },
  ];
  assert.deepEqual(todayGithub({ issues }, GYM), [{ projectPath: GYM.path, projectName: "happiergym", number: 4, title: "Bug", url: "g4" }]);
  assert.equal(todayGithub({ issues }, { path: "/code/gym" })[0].projectName, "gym");
  assert.deepEqual(todayGithub({ error: "nope" }, GYM), []);
  assert.deepEqual(todayGithub(null, GYM), []);
});

test("Angelo is on it lists running tasks, PRs it watches instead of the owner, and its next scheduled Routine", () => {
  const watched = pr(1695, { checks: { state: "running", passed: 4, failed: 0, running: 2, skipped: 0, total: 6 } });
  const routines = [
    { id: "w1", name: "Watch #1695", angelo: true, enabled: true, trigger: { kind: "pull-request", url: watched.url, number: 1695 }, target: { kind: "chat" } },
    {
      id: "w0",
      name: "Old watch",
      angelo: true,
      enabled: true,
      completedAt: at(14, 9),
      trigger: { kind: "pull-request", url: pr(1600).url, number: 1600 },
      target: { kind: "chat" },
    },
    { id: "r2", name: "Weekly cleanup", enabled: true, nextRunAt: at(18, 16), trigger: { kind: "schedule" }, target: { kind: "orchestrator" } },
    { id: "r1", name: "Daily scout", enabled: true, nextRunAt: at(16, 9), trigger: { kind: "schedule" }, target: { kind: "orchestrator" } },
    { id: "r3", name: "Paused", enabled: false, nextRunAt: at(15, 11), trigger: { kind: "schedule" }, target: { kind: "orchestrator" } },
  ];
  const today = todaySections({
    now: NOW,
    tasks: [task("t3", { title: "Fix the rest timer drift", detail: "Writing tests", since: at(15, 9, 46) })],
    pullRequests: [watched],
    routines,
  });
  assert.deepEqual(
    today.working.map((item) => [item.title, item.meta, Boolean(item.idle)]),
    [
      ["Fix the rest timer drift", "Writing tests · 14 min", false],
      ["Watching #1695 until it merges", "2 checks left", false],
      ["Daily scout", "Next at 09:00 tomorrow", true],
    ],
  );
  assert.deepEqual(today.needs, [], "a PR Angelo watches doesn't need the owner too");
});

test("Done today keeps today's finished tasks and merged PRs, newest first", () => {
  const today = todaySections({
    now: NOW,
    tasks: [
      task("t4", { title: "Tests passed in happiergym", column: "done", doneAt: at(15, 8) }),
      task("t5", { title: "Yesterday's work", column: "done", doneAt: at(14, 18) }),
    ],
    pullRequests: [
      pr(1697, { state: "MERGED", title: "feat(settings): the settings search", mergedAt: new Date(at(15, 9)).toISOString() }),
      pr(1600, { state: "MERGED", mergedAt: new Date(at(13, 9)).toISOString() }),
      pr(1601, { state: "MERGED", authored: false, mergedAt: new Date(at(15, 9)).toISOString() }),
    ],
  });
  assert.deepEqual(
    today.done.map((item) => item.title),
    ["Merged the settings search, #1697", "Tests passed in happiergym"],
  );
});

test("one Project's Today drops the other Projects' rows and the ones that have none", () => {
  const today = todaySections({
    now: NOW,
    project: MILAGRE.path,
    tasks: [task("t6", { column: "needs", kind: "failed", detail: "Couldn't start" })],
    pullRequests: [pr(1702, { reviewDecision: "APPROVED" }), pr(1703, { reviewDecision: "APPROVED", projects: [GYM] })],
    linear: [{ key: "MAG-1", title: "No Project", url: "https://linear.app/x/issue/MAG-1" }],
  });
  assert.deepEqual(
    today.needs.map((item) => item.title),
    ["Pull request 1702"],
  );
  assert.deepEqual(today.queue, []);
});

test("a Board ask becomes Today's ask, and time reads short", () => {
  const approval = {
    kind: "approval",
    request: { requestId: "r1", kind: "command", tool: "Bash", title: "Run this command?", command: "npm publish --dry-run" },
  };
  assert.deepEqual(todayAsk(approval, "/p#1"), { kind: "approval", chatId: "/p#1", requestId: "r1", text: "Allow npm publish --dry-run?", whole: true });
  const question = { kind: "question", request: { requestId: "q1", questions: [{ question: "Which branch?" }] } };
  assert.deepEqual(todayAsk(question, "/p#1"), { kind: "question", chatId: "/p#1", requestId: "q1", text: "Which branch?" });
  assert.equal(todayAsk(approval, null), null);
  assert.deepEqual(
    [todayAgo(NOW - 20_000, NOW), todayAgo(at(15, 9, 48), NOW), todayAgo(at(15, 7), NOW), todayAgo(at(13, 10), NOW)],
    ["just now", "12 min", "3 h", "2 d"],
  );
  const fresh = task("t9", { title: "Pick a title", column: "needs", kind: "question", ask: todayAsk(question, "/p#1"), since: NOW - 20_000 });
  assert.equal(todaySections({ tasks: [fresh], now: NOW }).needs[0].meta, "Pick a title · asked just now");
  assert.deepEqual(
    [nextRunText(at(15, 16), NOW), nextRunText(at(16, 9), NOW), nextRunText(at(18, 16), NOW)],
    ["Next at 16:00", "Next at 09:00 tomorrow", "Next on Fri 16:00"],
  );
});

test("an action's key tells one action from another in the same row", () => {
  const allow = { kind: "allow", label: "Allow", chatId: "/p#1", requestId: "r1", taskId: "t1" };
  assert.notEqual(todayActionKey(allow), todayActionKey({ ...allow, requestId: "r2" }));
  assert.notEqual(todayActionKey(allow), todayActionKey({ kind: "answer", label: "Review", taskId: "t1" }));
  const merge = { kind: "merge", label: "Merge", url: pr(1).url, number: 1, cwd: "/p", head: "a" };
  assert.notEqual(todayActionKey(merge), todayActionKey({ ...merge, head: "b" }));
  assert.notEqual(todayActionKey(merge), todayActionKey({ kind: "open-pr", label: "Open", url: pr(1).url, number: 1, cwd: "/p" }));
});

test("Today keeps Project names and routes links in every section, including merged and watched PRs", () => {
  const watched = pr(3);
  const issue = { projectPath: GYM.path, projectName: GYM.name, number: 4, url: "https://github.com/x/y/issues/4", title: "Issue" };
  const linear = { key: "A-1", title: "Ticket", url: "https://linear.app/x/issue/A-1", projectName: "Website" };
  const today = todaySections({
    now: NOW,
    github: [issue],
    linear: [linear],
    pullRequests: [pr(1), pr(2, { authored: false, reviewRequested: true }), watched, pr(4, { state: "MERGED", mergedAt: new Date(NOW).toISOString() })],
    routines: [{ id: "r", trigger: { kind: "pull-request", url: watched.url, number: 3 }, angelo: true }],
  });
  for (const row of [today.needs[0], today.queue[2], today.working[0], today.done[0]]) {
    assert.equal(row.projectName, "milagre");
    assert.equal(todayDestination(row, false).pr.url, row.url);
    assert.deepEqual(todayDestination(row, true), { kind: "external", url: row.url });
  }
  assert.equal(today.queue[0].projectName, "Website");
  assert.equal(today.queue[1].projectName, "happiergym");
  assert.equal(todayDestination(today.queue[0], true).kind, "browser");
  assert.equal(todayDestination(today.queue[1], false).kind, "browser");
  assert.equal(todayDestination(today.queue[1], true).kind, "external");
  assert.deepEqual(todayDestination({ taskId: "ask" }, false), { kind: "task", id: "ask" });
  assert.deepEqual(todayLoading({ pullRequests: false, github: false, linear: false, routines: true }), {
    needs: true,
    queue: false,
    working: true,
    done: false,
  });
  assert.deepEqual(todayLoading({ pullRequests: false, github: true, linear: false, routines: false }), {
    needs: false,
    queue: true,
    working: false,
    done: false,
  });
});

test("Today compares all open Linear assignments with only the owner's merges today", () => {
  const linear = Array.from({ length: 1200 }, (_, i) => ({ url: `https://linear.app/a/issue/A-${i}`, key: `A-${i}`, title: "Task" }));
  const today = todaySections({
    now: NOW,
    linear,
    requests: [linear[0].url],
    tasks: [task("done", { column: "done", doneAt: NOW })],
    pullRequests: [pr(1, { state: "MERGED", mergedAt: new Date(NOW).toISOString() })],
  });
  assert.equal(today.queue.length, 1199);
  const bars = todayActivity(today.done, linear.length);
  assert.deepEqual(
    bars.map((bar) => bar.count),
    [1, 1200],
  );
  assert.equal(bars[1].percent, 100);
  assert.equal(todayActivity(today.done, null).length, 1);
  assert.deepEqual(
    todayActivity([], 0).map((bar) => bar.percent),
    [0, 0],
  );
});

test("a shared repository counts once and uses the selected Project for the icon and PR actions", () => {
  const projects = [MILAGRE, GYM];
  const pullRequests = [pr(1, { projects }), pr(2, { projects, state: "MERGED", mergedAt: new Date(NOW).toISOString() })];
  for (const project of [null, MILAGRE, GYM]) {
    const { needs, done } = todaySections({ now: NOW, pullRequests, project: project?.path });
    assert.equal(todayActivity(done, null)[0].count, 1);
    assert.equal(done[0].projectName, (project ?? MILAGRE).name);
    assert.equal(needs[0].action.cwd, (project ?? MILAGRE).cwd);
    assert.equal(needs[0].pr.projects[0].path, (project ?? MILAGRE).path);
  }
  assert.deepEqual(projects, [MILAGRE, GYM]);
});

test("legacy hosts can refresh Today rows without certifying totals", async () => {
  const linear = (key) => readTodayLinear(() => ({ issues: [{ key }] }));
  const issues = todayFeed(await linear("A-1"), await linear("A-2"));
  assert.equal(issues.complete, false);
  assert.equal(issues.items[0].key, "A-2");
  const pulls = (n) => readTodayPullRequests(({ state }) => ({ items: state === "open" ? [pr(n)] : [] }), NOW);
  const updated = todayFeed(await pulls(1), await pulls(2));
  assert.equal(updated.complete, false);
  assert.deepEqual(updated.items, [pr(2)]);
});

test("a failed refresh keeps a successful empty Today feed empty", async () => {
  const empty = { items: [], complete: true };
  const partial = await readTodayPullRequests(({ state }) => (state === "open" ? { items: [pr(1)] } : { items: [], coveredSince: null }), NOW);
  assert.deepEqual(todayFeed(empty, partial), { items: [], complete: false });
  assert.deepEqual(todayFeed(undefined, partial).items, [pr(1)]);
});

test("a quiet open PR failure retains open rows and still updates the covered merge count", async () => {
  const previous = { items: [pr(1), pr(2)], complete: true };
  const merged = pr(2, { state: "MERGED", mergedAt: new Date(NOW).toISOString() });
  const read = (refreshFailed) =>
    readTodayPullRequests(
      ({ state, updatedSince }) => (state === "open" ? { items: [], errors: [], refreshFailed } : { items: [merged], coveredSince: updatedSince }),
      NOW,
    );
  const quiet = await read(true);
  const feed = todayFeed(previous, quiet);
  const offline = todayFeed(undefined, null);
  const partial = todayFeed(offline, { ...quiet, items: [pr(3), merged] });
  assert.deepEqual(partial.items, [pr(3), merged]);
  assert.deepEqual(todayFeed(undefined, { ...quiet, items: [pr(2), merged] }).items, [merged]);
  assert.equal(feed.complete, false);
  assert.equal(feed.failure, "open");
  assert.deepEqual(feed.items, [pr(1), merged]);
  const failed = { pullRequests: true, openOnly: true, github: false, linear: false, routines: false };
  assert.deepEqual(todayLoading(failed), { needs: true, queue: true, working: true, done: false });
  assert.equal(todayActivity([{ pr: merged }], null, failed)[0].count, 1);
  assert.deepEqual(todayFeed(feed, await read(false)), { items: [merged], complete: true });
});

test("Today shows a single all-clear only once every list is empty and available", () => {
  const lists = todaySections({});
  const settled = { needs: false, queue: false, working: false, done: false };
  assert.equal(todayIsClear(lists, settled, settled), true);
  for (const key of Object.keys(lists)) {
    const pending = { ...settled, [key]: true };
    assert.equal(todayIsClear(lists, pending, settled), false);
    assert.equal(todayIsClear(lists, settled, pending), false);
    assert.equal(todayIsClear({ ...lists, [key]: [{}] }, settled, settled), false);
  }
});

test("Today never treats failed, incomplete or unsupported PR reads as an exact total", async () => {
  const failed = await readTodayPullRequests(async () => {
    throw new Error("offline");
  }, NOW);
  assert.deepEqual(failed, { items: [], complete: false, failure: "read" });
  const old = await readTodayPullRequests(() => ({ items: [] }), NOW);
  assert.equal(old.complete, false);
  const read = (errors) =>
    readTodayPullRequests(({ state, updatedSince }) => (state === "open" ? { items: [] } : { items: [pr(1)], coveredSince: updatedSince, errors }), NOW);
  assert.equal((await read(["page unavailable"])).complete, false);
  const loaded = await read([]);
  assert.equal(loaded.complete, true);
  assert.deepEqual(todayFeed(loaded, failed), { items: loaded.items, complete: false });
  assert.deepEqual(todayFeed(undefined, null), { items: [], complete: false, failure: "read" });
  assert.deepEqual(todayFeed(failed, loaded), loaded);
  assert.deepEqual(
    todayActivity([], 2, { pullRequests: true, linear: true }).map(({ count, percent }) => [count, percent]),
    [
      [null, 0],
      [null, 0],
    ],
  );
});
