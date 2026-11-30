import assert from "node:assert/strict";
import test from "node:test";
import {
  cheerLabel,
  leadStatus,
  newlyDone,
  orchestratorStats,
  pendingMessage,
  startCountdown,
  stepStatus,
  threadRows,
  threadTimeLabel,
} from "./orchestrator-thread.mjs";

const NOW = new Date(2026, 10, 28, 12, 0).getTime();
const MIN = 60_000;
const DAY = 86_400_000;
const message = (id, at, extra = {}) => ({ id, at, role: "user", kind: "text", text: id, taskId: null, images: 0, pending: false, brief: null, ...extra });

test("a time line opens the conversation and each gap of 15 minutes or more", () => {
  const rows = threadRows([message("a", NOW - 60 * MIN), message("b", NOW - 59 * MIN), message("c", NOW - 10 * MIN)], NOW, "en-US");
  assert.deepEqual(
    rows.map((row) => (row.type === "time" ? row.label : row.message.id)),
    ["Today 11:00 AM", "a", "b", "Today 11:50 AM", "c"],
  );
});

test("time lines say Today, Yesterday or the date", () => {
  assert.equal(threadTimeLabel(NOW - DAY, NOW, "en-US"), "Yesterday 12:00 PM");
  assert.equal(threadTimeLabel(NOW - 3 * DAY, NOW, "en-US"), "Nov 25, 12:00 PM");
});

test("a waiting task counts down in whole seconds and never shows zero", () => {
  assert.equal(startCountdown({ state: "waiting", startAt: NOW + 9_200 }, NOW), 10);
  assert.equal(startCountdown({ state: "waiting", startAt: NOW - 500 }, NOW), 1);
  assert.equal(startCountdown({ state: "started", startAt: NOW + 9_000 }, NOW), null);
});

test("the working line follows the newest message still being read", () => {
  assert.equal(pendingMessage([message("a", 1, { pending: true }), message("b", 2, { role: "bot" })])?.id, "a");
  assert.equal(pendingMessage([message("a", 1)]), null);
});

test("stats count today's starts and finishes over 7 days and split the week across computers", () => {
  const stats = orchestratorStats(
    [
      { createdAt: NOW - MIN, doneAt: null, column: "running", computer: null },
      { createdAt: NOW - 2 * MIN, doneAt: NOW - MIN, column: "done", computer: "Santo" },
      { createdAt: NOW - DAY, doneAt: null, column: "review", computer: "Santo" },
      { createdAt: NOW - 9 * DAY, doneAt: null, column: "needs", computer: "mbp" },
    ],
    NOW,
  );
  assert.deepEqual(stats.started, { today: 2, series: [0, 0, 0, 0, 0, 1, 2] });
  assert.deepEqual(stats.done, { today: 1, series: [0, 0, 0, 0, 0, 0, 1] });
  assert.equal(stats.review, 1);
  assert.equal(stats.needs, 1);
  assert.deepEqual(stats.computers, [
    { name: "Santo", count: 2, share: 67 },
    { name: null, count: 1, share: 33 },
  ]);
});

test("only a move into Done seen on settled data cheers, so opening the page never replays old ones", () => {
  const loading = [
    { id: "merged-long-ago", column: "review", settled: false },
    { id: "running", column: "running", settled: true },
  ];
  let look = newlyDone(new Map(), loading);
  assert.deepEqual(look.done, []);
  look = newlyDone(look.seen, [
    { id: "merged-long-ago", column: "done", settled: true },
    { id: "running", column: "running", settled: true },
  ]);
  assert.deepEqual(look.done, [], "a PR read after opening is not a fresh merge");
  look = newlyDone(look.seen, [
    { id: "merged-long-ago", column: "done", settled: true },
    { id: "running", column: "done", settled: true },
  ]);
  assert.deepEqual(look.done, ["running"]);
  assert.deepEqual(newlyDone(look.seen, [{ id: "running", column: "done", settled: true }]).done, [], "Done stays Done");
});

test("a run of finished tasks reads as one line", () => {
  assert.equal(cheerLabel([{ title: "Fix login", merged: true }]), "Merged Fix login");
  assert.equal(cheerLabel([{ title: "Fix login", merged: false }]), "Finished Fix login");
  assert.equal(
    cheerLabel([
      { title: "a", merged: true },
      { title: "b", merged: true },
    ]),
    "Merged 2 PRs",
  );
  assert.equal(
    cheerLabel([
      { title: "a", merged: false },
      { title: "b", merged: false },
    ]),
    "Finished 2 tasks",
  );
  assert.equal(
    cheerLabel([
      { title: "a", merged: true },
      { title: "b", merged: true },
      { title: "c", merged: false },
    ]),
    "Merged 2 PRs · finished 1 task",
  );
});

test("a task's start shows once, and starts in a row fold together", () => {
  const at = NOW - 60_000;
  const messages = [
    { id: "u1", role: "user", kind: "text", text: "add a README", at, taskId: "a" },
    { id: "b1", role: "bot", kind: "brief", text: "On it.", at, taskId: "a", brief: { summary: "README" } },
    { id: "s1", role: "event", kind: "started", text: "Started", at, taskId: "a" },
    { id: "s2", role: "event", kind: "started", text: "Started", at, taskId: "b" },
    { id: "s3", role: "event", kind: "started", text: "Started", at, taskId: "c" },
    { id: "s4", role: "event", kind: "started", text: "Started", at: at + 1, taskId: "d" },
    { id: "u2", role: "user", kind: "text", text: "thanks", at: at + 2, taskId: null },
    { id: "s5", role: "event", kind: "started", text: "Started", at: at + 3, taskId: "e" },
  ];
  const rows = threadRows(messages, NOW).filter((row) => row.type !== "time");
  assert.deepEqual(
    rows.map((row) => (row.type === "started" ? `started:${row.messages.map((message) => message.id).join("+")}` : row.key)),
    ["u1", "b1", "started:s2+s3+s4", "u2", "s5"],
  );
});

test("the working line says what the Orchestrator is doing, from the router's line and its Chat's steps", () => {
  assert.equal(leadStatus("Checking your calendar."), "Checking your calendar…");
  assert.equal(leadStatus(""), null);
  assert.equal(
    stepStatus({ kind: "search", title: "Searched the web for `passkey support in Electron`" }),
    "Searching the web for passkey support in Electron…",
  );
  assert.equal(stepStatus({ kind: "read", title: "Read `auth.ts`" }), "Reading auth.ts…");
  assert.equal(stepStatus({ kind: "search", title: "Searched for `passkey` in `apps/desktop`" }), "Searching for passkey…");
  assert.equal(stepStatus({ kind: "other", title: "Used `search_messages` from slack_company_a" }), "Using Slack company a…");
  assert.equal(stepStatus({ kind: "other", title: "Used `linear__list_issues` from milagre" }), "Using Linear…");
  assert.equal(stepStatus({ kind: "shell", title: "Ran `git log -5`" }), "Running a command…");
  assert.equal(
    stepStatus({ kind: "shell", title: "Ran `cat package.json`", description: "Check the Electron version in package.json" }),
    "Checking the Electron version in package.json…",
  );
  assert.equal(stepStatus({ kind: "shell", title: "Ran `ls`", description: "Project files" }), "Project files…");
  assert.equal(stepStatus({ kind: "thinking", title: "Thinking" }), "Thinking…");
  assert.equal(stepStatus({ kind: "other", title: "Updated the to-do list" }), "Working on it…");
  assert.ok(stepStatus({ kind: "search", title: `Searched the web for ${"x".repeat(200)}` }).length <= 80);
});
