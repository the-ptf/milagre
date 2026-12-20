import assert from "node:assert/strict";
import test from "node:test";
import {
  agentOpening,
  askedAfter,
  warmWhileTyping,
  cheerLabel,
  lastStarted,
  startingStatus,
  workingLine,
  leadStatus,
  newlyDone,
  sectionOpen,
  parseSections,
  pendingMessage,
  startCountdown,
  startLabel,
  stepStatus,
  threadRows,
  threadTimeLabel,
  leadingSkill,
  sentPrompts,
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
  assert.equal(startLabel({ state: "waiting", startAt: NOW + 2_100 }, NOW), "Starting in 3 s");
  assert.equal(startLabel({ state: "waiting", startAt: NOW + 2_100 }, NOW, "Starts in"), "Starts in 3 s");
  assert.equal(startLabel({ state: "waiting", startAt: null }, NOW), "Waiting for you");
  assert.equal(startLabel({ state: "started", startAt: null }, NOW), null);
});

test("the working line follows the newest message still being read", () => {
  assert.equal(pendingMessage([message("a", 1, { pending: true }), message("b", 2, { role: "bot" })])?.id, "a");
  assert.equal(pendingMessage([message("a", 1)]), null);
});

test("every task section starts open except Done, then follows the device's saved choice", () => {
  assert.equal(sectionOpen({}, "running"), true);
  assert.equal(sectionOpen({}, "done"), false);
  assert.equal(sectionOpen({ done: true, running: false }, "done"), true);
  assert.equal(sectionOpen({ done: true, running: false }, "running"), false);
});

test("saved sections keep only true or false and survive damaged storage", () => {
  assert.deepEqual(parseSections('{"done":true,"review":"yes","needs":false}'), { done: true, needs: false });
  assert.deepEqual(parseSections("not json"), {});
  assert.deepEqual(parseSections("[1]"), {});
  assert.deepEqual(parseSections(null), {});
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

test("a task started on a call and a result reported back later get their own rows, so they show while the call's row is hidden", () => {
  const at = NOW - 60_000;
  const messages = [
    { id: "u1", role: "user", kind: "text", text: "how is the build?", at, call: "c1" },
    { id: "b1", role: "bot", kind: "text", text: "Green.", at: at + 1 },
    { id: "u2", role: "user", kind: "text", text: "fix the login bug", at: at + 2, call: "c1", taskId: "a" },
    { id: "b2", role: "bot", kind: "brief", text: "On it.", at: at + 3, taskId: "a", brief: { summary: "Login" } },
    { id: "u3", role: "user", kind: "text", text: "thanks", at: at + 4, call: "c1" },
    { id: "b3", role: "bot", kind: "text", text: "Sure.", at: at + 5 },
    { id: "f1", role: "event", kind: "failed", text: "Failed", at: at + 6, taskId: "b" },
    { id: "r1", role: "bot", kind: "text", text: "The build is green again.", at: at + 7, answers: "u1", report: true },
    { id: "u4", role: "user", kind: "text", text: "typed", at: at + 8 },
  ];
  const rows = threadRows(messages, NOW).filter((row) => row.type !== "time");
  assert.deepEqual(
    rows.map((row) => row.key),
    ["call-u1", "b2", "f1", "r1", "u4"],
    "a result Angelo reports back after the call moved on shows on its own, like a task's messages",
  );
  assert.deepEqual(
    rows[0].messages.map((message) => message.id),
    ["u1", "b1", "u2", "b2", "u3", "b3", "f1", "r1"],
  );
});

test("↑ in Angelo's composer walks back through typed messages only, each once", () => {
  const message = (text, extra = {}) => ({ role: "user", kind: "text", text, ...extra });
  const messages = [
    message("fix the timer"),
    { role: "bot", kind: "text", text: "On it" },
    message("ship it"),
    message("said on a call", { call: "c1" }),
    message("from a Routine", { routine: { routineId: "r", name: "Nightly" } }),
    message("milagre-ade", { kind: "answer" }),
    message("fix the timer"),
    message("  "),
  ];
  assert.deepEqual(sentPrompts(messages), ["ship it", "fix the timer"]);
  assert.deepEqual(sentPrompts(messages, 1), ["fix the timer"]);
});

test("the skill a message opens with, without its slash", () => {
  assert.equal(leadingSkill("/verify-milagre the composer"), "verify-milagre");
  assert.equal(leadingSkill("  /tldr"), "tldr");
  assert.equal(leadingSkill("review /tldr later"), null);
  assert.equal(leadingSkill("/path/to/file"), null);
  assert.equal(leadingSkill(null), null);
});

test("the working line follows a message, then the task's start steps, then its agent until it writes", () => {
  const routing = { state: "routing", step: null, computer: null, createdAt: 5 };
  assert.deepEqual(workingLine({ id: "m", at: 3, status: null, call: null }, routing), { since: 3, status: "Reading your message…", messageId: "m" });
  assert.deepEqual(workingLine({ id: "m", at: 3, status: "Deciding what to do with it…", call: null }, routing), {
    since: 3,
    status: "Deciding what to do with it…",
    messageId: "m",
  });
  assert.equal(workingLine({ id: "m", at: 3, status: null, call: "c1" }, routing), null);
  assert.deepEqual(workingLine(null, routing), { since: 5, status: "Starting the task…" });
  assert.deepEqual(workingLine(null, { ...routing, step: "worktree" }), { since: 5, status: "Making the Worktree…" });
  assert.deepEqual(workingLine(null, { ...routing, step: "account", computer: "Studio" }), { since: 5, status: "Starting on Studio…" });
  const started = { state: "started", provider: "codex", createdAt: 5 };
  assert.deepEqual(workingLine(null, null, { task: started, status: agentOpening(started, { text: "", steps: [] }) }), { since: 5, status: "Starting Codex…" });
  assert.equal(workingLine(null, null, { task: started, status: agentOpening(started, { text: "On it.", steps: [] }) }), null);
  assert.equal(workingLine(null, null, null), null);
});

test("a started agent's opening is its latest step until it writes, and nothing once it stops", () => {
  const task = { state: "started", provider: "claude" };
  assert.equal(agentOpening(task, { text: "", steps: [{ kind: "thinking", title: "Thinking" }] }), "Thinking…");
  assert.equal(agentOpening(task, { text: " ", steps: [{ kind: "read", title: "Read `a.ts`" }] }), "Reading a.ts…");
  assert.equal(agentOpening(task, undefined), "Starting Claude…", "its run hasn't reached this app yet");
  assert.equal(agentOpening(task, undefined, { summary: { lastOutcome: "completed" } }), null);
  const busy = Array.from({ length: 4 }, () => ({ kind: "read", title: "Read `a.ts`" }));
  assert.equal(agentOpening(task, { text: "", steps: busy }), null, "past its first steps the task card shows it working");
  assert.equal(agentOpening(task, { model: "haiku" }), null, "a phone's run summary can't say what it is doing");
  assert.equal(agentOpening({ ...task, state: "routing" }, { text: "", steps: [] }), null);
});

test("start steps only show while a task is being placed", () => {
  assert.equal(startingStatus({ state: "routing", step: "chat", computer: null }), "Opening the Chat…");
  assert.equal(startingStatus({ state: "routing", step: null, computer: null }), null);
  assert.equal(startingStatus({ state: "started", step: "chat", computer: null }), null);
  assert.equal(
    lastStarted([
      { role: "user", kind: "text", taskId: "t1" },
      { role: "event", kind: "started", taskId: "t1" },
    ]),
    "t1",
  );
  assert.equal(
    lastStarted([
      { role: "event", kind: "started", taskId: "t1" },
      { role: "user", kind: "text", taskId: null },
    ]),
    null,
  );
});

test("typing to Angelo warms its router once, then again after ten seconds", () => {
  let clock = 0;
  let warmed = 0;
  const typed = warmWhileTyping(
    () => (warmed += 1),
    () => clock,
  );
  typed("  ");
  assert.equal(warmed, 0);
  typed("f");
  typed("fi");
  clock = 9_999;
  typed("fix");
  assert.equal(warmed, 1);
  clock = 10_000;
  typed("fix the");
  assert.equal(warmed, 2);
});

test("a question Angelo asks before starting follows the last message row about its task", () => {
  const question = { text: "Settings or the top bar?", options: [] };
  const row = (id, taskId) => ({ type: "message", key: id, message: { id, taskId } });
  const rows = [
    row("m1", "t1"),
    { type: "time", key: "time-m2", label: "Today" },
    row("m2", null),
    { type: "call", key: "call-m3", call: "c1", messages: [{ id: "m3", taskId: "t1" }] },
    row("m4", null),
  ];
  const tasks = [
    { id: "t1", state: "needs-answer", question },
    { id: "t2", state: "needs-answer", question },
    { id: "t3", state: "waiting", question: null },
  ];
  assert.deepEqual(
    [...askedAfter(rows, tasks)],
    [
      ["m1", ["t1"]],
      ["m4", ["t2"]],
    ],
  );
  assert.equal(askedAfter([], tasks).size, 0);
  const onlyCall = [{ type: "call", key: "call-m9", call: "c2", messages: [{ id: "m9", taskId: null }] }];
  assert.deepEqual([...askedAfter(onlyCall, tasks.slice(0, 1))], [["call-m9", ["t1"]]]);
});
