import { glassesPromptItems } from "./glasses-board-prompts.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentRun } from "@milagre/shared/agent-runs";
import type { AgentSession } from "@milagre/shared/model";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import {
  awayCopy,
  hasSavedTaskMessages,
  opensChat,
  withAway,
  withoutAsks,
  boardCounts,
  boardItem,
  columnItems,
  modelAndEffort,
  projectName,
  relativeAge,
  shownPullRequestMark,
} from "./orchestrator-board.ts";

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
  checks: [],
  rulesApproved: false,
  fixRounds: 0,
  reroutes: 0,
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

test("a finished task whose Chat offered designs asks for a pick on the phone too", () => {
  const options = ["A", "B", "C"].map((title) => ({ id: title.toLowerCase(), title }));
  const offered = { chat: chat({ summary: { count: 4, lastOutcome: "completed", designOptions: options } as AgentSession["summary"] }) };
  const item = boardItem(task(), offered, null, 0);
  assert.equal(item.column, "needs");
  assert.equal(item.detail, "Pick a design to continue: 3 options are waiting (A, B, C).");
  assert.deepEqual(item.designPick?.options, options);
  assert.equal(boardItem(task({ outcome: "reply" }), offered, null, 0).column, "needs");
  assert.equal(boardItem(task(), offered, "open", 0).designPick, null, "a PR outranks the pick");
  const blocked = { chat: chat({ ...offered.chat, orchestrator: { blocked: { reason: "Pick one." } } } as AgentSession) };
  assert.equal(boardItem(task(), blocked, null, 0).designPick?.note, "Blocked: Pick one.", "the agent's block shows beside the options");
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

test("Glasses mode leaves merge requests on the phone for explicit approval", () => {
  const item = (kind: "merge" | "command") =>
    boardItem(
      task({ outcome: "reply" }),
      { chat: chat(), run: run({ approvals: [{ kind, requestId: kind, tool: kind, title: kind, allowForChat: false }] }) },
      null,
      0,
    );
  const merge = item("merge");
  assert.equal(merge.ask?.kind, "approval");
  assert.deepEqual(
    glassesPromptItems([merge, item("command")]).map((row) => row.prompt.text),
    ["command"],
  );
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

test("until Angelo's snapshot is confirmed, a card doesn't show what its Chat waits on as current", () => {
  const question = { requestId: "q", questions: [{ id: "0", header: "", question: "Red or Blue?", options: [], multiSelect: false }] };
  const asking = { chat: chat(), run: run({ questions: [question] as never }) };
  assert.equal(boardItem(task({ outcome: "reply" }), asking, null, 0).column, "needs");
  const unconfirmed = boardItem(task({ outcome: "reply" }), withoutAsks(asking), null, 0);
  assert.deepEqual([unconfirmed.column, unconfirmed.ask], ["running", null]);
  const idle = { chat: chat(), run: run() };
  assert.equal(withoutAsks(idle), idle, "a Chat that waits on nothing is passed through");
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

test("a task opens its Chat only once the host has assigned it a Project and session", () => {
  const opens = (patch: Partial<OrchestratorTask>) => opensChat(boardItem(task(patch), undefined, null, 0));
  for (const state of ["routing", "waiting", "needs-answer", "needs-project", "failed"] as const) assert.equal(opens({ state }), false);
  assert.equal(opens({ projectPath: null }), false);
  assert.equal(opens({ sessionId: null }), false);
  assert.equal(opens({}), true);
  assert.equal(opens({ remoteComputerId: "studio" }), true);
  const failed = boardItem(task({ state: "failed" }), undefined, null, 0);
  assert.equal(opensChat(failed, "chat"), true);
  assert.equal(opensChat(boardItem(task({ state: "failed", sessionId: null }), undefined, null, 0), "chat"), false);
  const unpaired = withAway(failed, { reason: "unpaired", computer: "Studio", seen: 0 }, 0);
  assert.equal(opensChat(unpaired, "chat"), false);
});

test("an unreachable task names the computer and never offers stale live controls", () => {
  const item = boardItem(task(), { chat: chat(), run: run() }, null, 0);
  const away = { computer: "Studio", reason: "offline", seen: 60000 } as const;
  const offline = withAway(item, away, 780000);
  assert.equal(offline.detail, "Studio offline · seen 12m ago");
  assert.equal(offline.mark, null);
  assert.equal(offline.opening, null);
  assert.equal(offline.ask, null);
  assert.equal(offline.mergeTarget, null);
  assert.equal(opensChat(offline), true);
  assert.match(awayCopy(away, true, true).body, /saved copy.*Queued replies stay with this Chat.*unsent replies/);
  assert.match(awayCopy(away, true, false).body, /Open the saved copy/);
  for (const inChat of [true, false]) assert.match(awayCopy(away, false, inChat).body, /no saved messages/);
  const unpaired = withAway(item, { ...away, reason: "unpaired" }, 780000);
  assert.equal(opensChat(unpaired), false);
  assert.match(unpaired.detail, /Studio isn't paired/);
  assert.equal(withAway(item, null, 780000), item);
});

test("offline navigation needs a transcript for this Chat, even when its Project preview contains message snippets", () => {
  const project = { state: { messages: [{ session_id: 4 }] } };
  const preview = { project, previewOnly: true };
  assert.equal(hasSavedTaskMessages(undefined, 4, 1), false);
  assert.equal(hasSavedTaskMessages(preview, 4), false);
  assert.equal(hasSavedTaskMessages(preview, 4, 2), true);
  assert.equal(hasSavedTaskMessages({ project }, 4), true);
  assert.equal(hasSavedTaskMessages({ project }, 8), false);
  const lean = { project: { state: { messagesInChats: true } } };
  assert.equal(hasSavedTaskMessages(lean, 4, 0), false);
  assert.equal(hasSavedTaskMessages(lean, 4, 1), true);
});
