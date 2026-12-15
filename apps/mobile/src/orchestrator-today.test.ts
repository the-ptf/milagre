import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentRun } from "@milagre/shared/agent-runs";
import type { AgentSession } from "@milagre/shared/model";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import { boardItem, type BoardItem } from "./orchestrator-board.ts";
import { todayDate, todayGithub, todayLinear, todayTasks } from "./orchestrator-today.ts";

const task = (patch: Partial<OrchestratorTask> = {}): OrchestratorTask =>
  ({
    id: "t1",
    prompt: "fix the rest timer",
    title: "Fix the rest timer",
    projectPath: "/code/gym",
    worktreeId: "1",
    sessionId: 4,
    state: "started",
    error: null,
    createdAt: 1000,
    question: null,
    reason: { project: null, role: null, account: null, computer: null },
    answered: [],
    outcome: "pull-request",
    permissionMode: "auto",
    ...patch,
  }) as OrchestratorTask;
const todayTask = (item: BoardItem) => todayTasks([item])[0]!;
const chat = (patch: Partial<AgentSession> = {}) => ({ id: 4, worktree_id: 1, agent_name: "claude", status: "idle", ...patch }) as AgentSession;

test("a Board card becomes Today's task with the Chat's ask, the routing kinds renamed and the done time", () => {
  const asking = todayTask(
    boardItem(
      task(),
      {
        chat: chat(),
        run: {
          text: "",
          model: "x",
          steps: [],
          approvals: [{ requestId: "r1", title: "npm test", command: "npm test" }],
          questions: [],
          answered: {},
        } as unknown as AgentRun,
      },
      null,
      0,
    ),
  );
  assert.deepEqual([asking.id, asking.column, asking.kind, asking.since, asking.projectPath], ["t1", "needs", "chat", 1000, "/code/gym"]);
  assert.deepEqual(asking.ask, { kind: "approval", chatId: "/code/gym#4", requestId: "r1", text: "npm test" });
  assert.equal(todayTask(boardItem(task({ state: "needs-answer", question: { text: "Which?", options: [] } }), undefined, null, 0)).kind, "answer");
  assert.equal(todayTask(boardItem(task({ state: "needs-project" }), undefined, null, 0)).kind, "pick-project");
  const held = todayTask(boardItem(task({ state: "waiting", startAt: null }), undefined, null, 0));
  assert.deepEqual([held.column, held.kind], ["needs", "held"]);
  assert.equal(todayTask(boardItem(task({ state: "waiting", startAt: 9000 }), undefined, null, 0)).column, "running");
  assert.deepEqual(todayTasks([boardItem(task({ state: "routing" }), undefined, null, 0)]), []);
  const done = todayTask(boardItem(task(), { chat: chat({ done_at: 5000 }) }, null, 0));
  assert.deepEqual([done.column, done.doneAt, done.ask], ["done", 5000, null]);
});

test("issues map to Today's rows and a failed read maps to none", () => {
  assert.deepEqual(todayLinear({ issues: [{ key: "RD-1", title: "Fix", url: "u", priority: 1, state: {} } as never] }), [
    { key: "RD-1", title: "Fix", url: "u", priority: 1 },
  ]);
  assert.deepEqual(todayLinear({ error: "nope" }), []);
  assert.deepEqual(todayGithub({ issues: [{ number: 4, title: "Bug", url: "g" }] }, { path: "/code/gym", name: "gym" }), [
    { projectPath: "/code/gym", projectName: "gym", number: 4, title: "Bug", url: "g" },
  ]);
  assert.deepEqual(todayGithub(null, { path: "/code/gym" }), []);
});

test("the header date reads weekday, day and month", () => {
  assert.equal(todayDate(new Date(2026, 11, 15, 10).getTime()), "Tuesday, 15 December");
});
