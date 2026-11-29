import assert from "node:assert/strict";
import test from "node:test";
import { orchestratorStats, pendingMessage, startCountdown, threadRows, threadTimeLabel } from "./orchestrator-thread.mjs";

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
