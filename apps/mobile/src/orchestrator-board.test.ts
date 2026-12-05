import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentRun } from "@milagre/shared/agent-runs";
import type { AgentSession } from "@milagre/shared/model";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import { boardCounts, boardItem, columnItems, modelAndEffort, projectName, relativeAge, shownPullRequestMark } from "./orchestrator-board.ts";

const task = (patch: Partial<OrchestratorTask> = {}): OrchestratorTask => ({
  id: "t1",
  prompt: "fix the rest timer",
  title: "Fix the rest timer",
  projectPath: "/code/gym",
  worktreeId: "1",
  sessionId: 4,
  computer: null,
  remoteComputerId: null,
  remoteTaskId: null,
  role: "build",
  provider: "claude",
  model: "claude-opus-5-5",
  effort: "high",
  accountId: null,
  reason: { project: "Matched “gym”", role: null, account: null, computer: null },
  request: null,
  question: null,
  startAt: null,
  state: "started",
  error: null,
  createdAt: 1000,
  permissionMode: "auto",
  answered: [],
  images: 0,
  limit: null,
  outcome: "pull-request",
  ...patch,
});
const run = (patch: Partial<AgentRun> = {}) =>
  ({ text: "Editing RestTimer.swift", model: "x", steps: [], approvals: [], questions: [], answered: {}, ...patch }) as AgentRun;
const chat = (patch: Partial<AgentSession> = {}) => ({ id: 4, worktree_id: 1, agent_name: "claude", status: "idle", ...patch }) as AgentSession;

test("tasks the host is still routing, can't place or failed to start sit in their own cards", () => {
  assert.deepEqual(
    [boardItem(task({ state: "routing" }), undefined, null, 0), boardItem(task({ state: "needs-project" }), undefined, null, 0)].map((item) => [
      item.column,
      item.kind,
    ]),
    [
      ["running", "deciding"],
      ["needs", "needs-project"],
    ],
  );
  const failed = boardItem(task({ state: "failed", error: "No role has a model." }), undefined, null, 0);
  assert.deepEqual([failed.column, failed.kind, failed.detail], ["needs", "failed", "No role has a model."]);
});

test("a briefed task counts down in Running and one the Orchestrator asks about waits in Needs you with its question", () => {
  const waiting = boardItem(task({ state: "waiting", startAt: 10_400 }), undefined, null, 1000);
  assert.deepEqual([waiting.column, waiting.kind, waiting.detail], ["running", "waiting", "Starts in 10 s"]);
  assert.equal(boardItem(task({ state: "waiting", startAt: null }), undefined, null, 1000).detail, "Waiting for you");
  const asking = boardItem(
    task({ state: "needs-answer", question: { text: "Should it follow the phone's setting?", options: [{ label: "Yes", description: "" }] } }),
    undefined,
    null,
    0,
  );
  assert.deepEqual([asking.column, asking.kind, asking.detail], ["needs", "needs-answer", "Should it follow the phone's setting?"]);
  assert.deepEqual(boardCounts([waiting, asking]), { running: 1, needs: 1, review: 0, done: 0 });
});

test("a started task follows its Chat: running, needing you, in review, then done", () => {
  assert.equal(boardItem(task(), undefined, null, 0).kind, "loading");
  const away = boardItem(task({ computer: "Studio", remoteComputerId: "c2", remoteTaskId: "r1" }), undefined, null, 0);
  assert.deepEqual([away.column, away.kind, away.detail], ["running", "remote", "Running on Studio"]);
  const working = boardItem(task(), { chat: chat(), run: run() }, null, 0);
  assert.deepEqual([working.column, working.mark, working.detail], ["running", "running", "Editing RestTimer.swift"]);
  const asking = boardItem(task(), { chat: chat(), run: run({ approvals: [{ title: "npm test" } as never] }) }, null, 0);
  assert.deepEqual([asking.column, asking.mark, asking.detail], ["needs", "waiting", "Asks to run: npm test"]);
  assert.equal(boardItem(task({ outcome: "merged" }), { chat: chat() }, "open", 0).column, "review");
  assert.equal(boardItem(task(), { chat: chat() }, "merged", 0).column, "done");
  assert.equal(boardItem(task(), { chat: chat({ done_at: 5 }) }, null, 0).column, "done");
  assert.equal(boardItem(task(), { chat: chat({ orchestrator: { taskId: "t1", hidden: false } }) }, null, 0).inSidebar, true);
});

test("columns count every card but a message still being read, and list the newest first", () => {
  const items = [
    boardItem(task({ id: "a", createdAt: 1 }), { chat: chat(), run: run() }, null, 0),
    boardItem(task({ id: "b", createdAt: 3, state: "routing" }), undefined, null, 0),
    boardItem(task({ id: "c", createdAt: 2, state: "failed" }), undefined, null, 0),
  ];
  assert.deepEqual(boardCounts(items), { running: 1, needs: 1, review: 0, done: 0 });
  assert.deepEqual(
    columnItems(items, "running").map((item) => item.task.id),
    ["a"],
  );
});

test("labels read as on the desktop", () => {
  assert.equal(modelAndEffort("claude", "claude-opus-5-5", "high"), "Opus 5.5 · High");
  assert.equal(modelAndEffort("claude", "made-up", null), "made-up");
  assert.equal(projectName("/code/gym", []), "gym");
  assert.equal(projectName("/code/gym", [{ path: "/code/gym", name: "happiergym" }]), "happiergym");
  assert.equal(relativeAge(0, 125 * 60000), "2h");
});

test("completed replies require the recorded outcome on the phone", () => {
  const finished = { chat: chat({ summary: { count: 2, lastOutcome: "completed" } as AgentSession["summary"] }) };
  const missing = boardItem(task(), finished, null, 0);
  assert.equal(missing.column, "needs");
  assert.match(missing.detail, /no PR verified/);
  assert.equal(boardItem(task(), finished, "open", 0).column, "done");
  assert.equal(boardItem(task(), finished, "closed", 0).column, "needs");
  assert.equal(boardItem(task({ outcome: "reply" }), finished, null, 0).column, "done");
  const accepted = boardItem(task(), { chat: chat({ done_at: 1, summary: finished.chat.summary }) }, null, 0);
  assert.equal(accepted.column, "done", "marking the Chat Done accepts it without a PR");
  assert.doesNotMatch(accepted.detail, /no PR verified/);
  assert.equal(boardItem(task({ outcome: "merged" }), finished, "open", 0).detail, "Waiting for the PR to merge.");
  assert.equal(boardItem(task(), { ...finished, run: run() }, "merged", 0).column, "running");
  assert.equal(boardItem(task(), { chat: chat() }, null, 0).column, "running");
});

test("a finished task is Done; one its agent marked blocked or that asks a question waits in Needs you with why", () => {
  const summary = { count: 2, lastOutcome: "completed" } as AgentSession["summary"];
  const reason = "Sign in to the resend MCP server with /mcp, then reply continue.";
  const blocked = chat({ summary, orchestrator: { taskId: "t1", hidden: true, blocked: { reason, at: 1 } } });
  assert.equal(boardItem(task({ outcome: "reply" }), { chat: chat({ summary }) }, null, 0).column, "done");
  const waiting = boardItem(task({ outcome: "reply" }), { chat: blocked }, null, 0);
  assert.deepEqual([waiting.column, waiting.detail], ["needs", `Blocked: ${reason}`]);
  const question = { requestId: "q", questions: [{ id: "0", header: "", question: "Which sender domain?", options: [], multiSelect: false }] };
  const asking = boardItem(task({ outcome: "reply" }), { chat: chat(), run: run({ questions: [question] as never }) }, null, 0);
  assert.deepEqual([asking.column, asking.mark, asking.detail], ["needs", "question", "Asks: Which sender domain?"]);
  assert.equal(boardItem(task({ outcome: "reply" }), { chat: blocked, run: run() }, null, 0).column, "running", "a new turn in a blocked task runs");
  assert.equal(boardItem(task({ outcome: "reply" }), { chat: { ...blocked, done_at: 5 } }, null, 0).column, "done", "marking the Chat Done accepts it");
});

test("a waiting card carries what its Chat asks, so the phone can answer it outside the Chat", () => {
  const question = { requestId: "q", questions: [{ id: "0", header: "", question: "Which sender?", options: [], multiSelect: false }] };
  const approval = { requestId: "a", title: "npm install" };
  const ask = (patch: Partial<AgentRun>) => boardItem(task({ outcome: "reply" }), { chat: chat(), run: run(patch) }, null, 0).ask;
  assert.deepEqual(ask({ questions: [question] as never }), { kind: "question", request: question });
  assert.equal(ask({ approvals: [approval] as never, questions: [question] as never })?.kind, "approval");
  assert.equal(ask({ approvals: [approval] as never, answered: { a: "allow" } })?.kind, undefined);
  assert.equal(boardItem(task({ state: "needs-project" }), undefined, null, 0).ask, null);
});

test("a done or in-review card leads with its PR mark; a running one keeps its own", () => {
  const finished = { chat: chat({ summary: { count: 2, lastOutcome: "completed" } as AgentSession["summary"] }) };
  const mark = { icon: "failed", tone: "red", label: "Pull request #7 open, CI failed" } as const;
  assert.equal(shownPullRequestMark(boardItem(task(), finished, "open", 0, undefined, mark)), mark);
  assert.equal(shownPullRequestMark(boardItem(task({ outcome: "merged" }), finished, "open", 0, undefined, mark)), mark);
  assert.equal(shownPullRequestMark(boardItem(task(), { ...finished, run: run() }, "open", 0, undefined, mark)), null);
  assert.equal(shownPullRequestMark(boardItem(task(), { chat: chat({ done_at: 1 }) }, null, 0)), null);
});

test("a Done card counts down to when its computer archives the Chat, as the Done list does", () => {
  const hour = 3_600_000;
  const now = 10 * hour;
  assert.equal(boardItem(task(), { chat: chat({ done_at: now - 2.5 * hour }) }, null, now, 8).countdown, "5:30");
  assert.equal(boardItem(task(), { chat: chat({ done_at: now - hour, archived: true }) }, null, now, 8).countdown, null, "an archived Chat is gone already");
  assert.equal(boardItem(task(), { chat: chat({ done_at: now }) }, null, now, 0).countdown, null, "with Never, nothing counts down");
  assert.equal(boardItem(task(), { chat: chat() }, "open", now, 8).countdown, null, "only Done cards count down");
});

test("a task the owner moved stays in that column on the phone too", () => {
  const moved = chat({ summary: { count: 2, lastOutcome: "completed" } as never, orchestrator: { taskId: "t1", hidden: true, column: "running" } });
  assert.equal(boardItem(task(), { chat: moved }, null, 0).column, "running");
});

test("accepted answers update all task lists before the next snapshot and never hide another request or computer", async () => {
  const { createAnswerReceipts } = await import("@milagre/shared/subchat-states");
  const answers = createAnswerReceipts();
  const key = JSON.stringify(["phone-host", "/code/gym#4"]);
  const request = { requestId: "question-1", questions: [] };
  const stale = run({ questions: [request] });
  const view = () => boardItem(task(), { chat: chat(), run: answers.apply(key, stale) }, null, 0);
  const response = Promise.withResolvers<boolean>();
  let notifications = 0;
  const release = answers.subscribe(() => notifications++);
  const sending = answers.send(key, request.requestId, () => response.promise);
  assert.equal(view().column, "needs", "keep the question available until submission succeeds");
  response.resolve(true);
  await sending;
  assert.equal(notifications, 1);
  assert.deepEqual([view().column, view().ask, view().mark], ["running", null, "running"]);
  answers.reconcile(key, stale);
  assert.equal(view().column, "running", "a delayed snapshot must not restore Answer");
  assert.equal(answers.apply("other-host", stale), stale);
  const next = run({ questions: [request, { ...request, requestId: "question-2" }] });
  assert.equal(boardItem(task(), { chat: chat(), run: answers.apply(key, next) }, null, 0).ask?.request.requestId, "question-2");
  assert.equal(stale.questions.length, 1, "do not mutate the host snapshot");
  answers.reconcile(key, run());
  assert.equal(answers.apply(key, stale), stale, "retire the receipt once the host catches up");
  release();
});

test("failed and refused answers leave the task answerable, including retry and approvals", async () => {
  const { createAnswerReceipts } = await import("@milagre/shared/subchat-states");
  const answers = createAnswerReceipts();
  const before = answers.snapshot();
  const original = run({ approvals: [{ requestId: "approval-1", title: "Run checks" } as never] });
  const view = () => boardItem(task(), { chat: chat(), run: answers.apply("task-chat", original) }, null, 0);
  await assert.rejects(
    answers.send("task-chat", "approval-1", async () => {
      throw new Error("Offline");
    }),
    /Offline/,
  );
  assert.equal(view().column, "needs");
  assert.equal(await answers.send("task-chat", "approval-1", async () => false), false);
  assert.equal(view().ask?.request.requestId, "approval-1");
  assert.equal(answers.snapshot(), before);
  await answers.send("task-chat", "approval-1", async () => true);
  assert.equal(view().column, "running");
  assert.equal(view().ask, null);
});
