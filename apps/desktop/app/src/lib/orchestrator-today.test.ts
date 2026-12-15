import assert from "node:assert/strict";
import test from "node:test";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import { boardCards } from "./orchestrator-board.ts";
import { taskRequests, todayTasks } from "./orchestrator-today.ts";

const NOW = 1_800_000_000_000;

function task(id: string, patch: Partial<OrchestratorTask> = {}): OrchestratorTask {
  return {
    id,
    prompt: `do ${id}`,
    title: `Task ${id}`,
    projectPath: "/p/app",
    worktreeId: "1",
    sessionId: null,
    computer: null,
    remoteComputerId: null,
    remoteTaskId: null,
    role: "build",
    provider: "claude",
    model: "claude-opus-5-5",
    effort: "high",
    accountId: null,
    reason: { project: null, role: null, account: null, computer: null },
    request: null,
    question: null,
    startAt: null,
    checks: [],
    rulesApproved: false,
    fixRounds: 0,
    state: "started",
    error: null,
    createdAt: NOW,
    permissionMode: "auto",
    answered: [],
    images: 0,
    limit: null,
    outcome: "pull-request",
    ...patch,
  };
}

test("Board cards become Today tasks, leaving out a message the router is still reading", () => {
  const question = { text: "Follow the phone's setting?", options: [] };
  const cards = boardCards(
    [
      task("t1", { state: "routing", projectPath: null }),
      task("t2", { state: "needs-answer", projectPath: null, question, createdAt: NOW - 5 }),
      task("t3", { state: "failed", error: "No role has a model", createdAt: NOW - 9 }),
      task("t4", { state: "waiting", startAt: null, createdAt: NOW - 12 }),
      task("t5", { state: "waiting", startAt: NOW + 9_000, createdAt: NOW - 15 }),
    ],
    {},
    {},
    NOW,
  );
  const tasks = todayTasks(cards);
  assert.deepEqual(
    tasks.map((entry) => [entry.id, entry.column, entry.kind, entry.question, entry.since]),
    [
      ["t2", "needs", "answer", "Follow the phone's setting?", NOW - 5],
      ["t3", "needs", "failed", null, NOW - 9],
      ["t4", "needs", "held", null, NOW - 12],
      ["t5", "running", "deciding", null, NOW - 15],
    ],
  );
  assert.equal(tasks[0]!.ask, null);
  assert.equal(tasks[1]!.detail, "No role has a model");
});

test("task requests carry the prompt and the owner's own words", () => {
  assert.deepEqual(taskRequests([task("a", { request: "fix ABC-1" }), task("b")]), ["do a", "fix ABC-1", "do b"]);
});
