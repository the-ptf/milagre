import assert from "node:assert/strict";
import test from "node:test";
import { nextRunText, todayAgo, todayAsk, todaySections } from "./orchestrator-today.mjs";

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
        ask: { kind: "approval", chatId: "/p/happiergym#4", requestId: "r1", text: "npm publish --dry-run" },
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
    ],
  );
  assert.deepEqual(today.needs[0].action, { kind: "allow", label: "Allow", chatId: "/p/happiergym#4", requestId: "r1", taskId: "t1" });
  assert.deepEqual(today.needs[3].action, { kind: "merge", label: "Merge", url: pr(1702).url, number: 1702, cwd: "/p/milagre" });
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
    request: { requestId: "r1", kind: "command", tool: "Bash", title: "Run a command", command: "npm publish --dry-run\necho done" },
  };
  assert.deepEqual(todayAsk(approval, "/p#1"), { kind: "approval", chatId: "/p#1", requestId: "r1", text: "npm publish --dry-run" });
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
