import { test } from "node:test";
import assert from "node:assert/strict";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import type { BoardItem } from "./orchestrator-board.ts";
import { taskQuickActions } from "./orchestrator-task-actions.ts";

const item = (kind: BoardItem["kind"], column: BoardItem["column"] = "running", sessionId: number | null = 4) => ({
  kind,
  column,
  task: { id: "t1", title: "Fix the rest timer", sessionId } as OrchestratorTask,
});
const methods = (entry: ReturnType<typeof item>) => taskQuickActions(entry).map((action) => action.method);

test("a task still deciding or waiting offers to cancel it, the way its sheet does", () => {
  assert.deepEqual(methods(item("deciding", "running", null)), ["orchestrator:task:undo"]);
  assert.deepEqual(methods(item("waiting", "running", null)), ["orchestrator:task:cancel"]);
  assert.deepEqual(methods(item("needs-answer", "needs", null)), ["orchestrator:task:cancel"]);
});

test("a task with a Chat offers delete, and a finished one can also just leave the list", () => {
  assert.deepEqual(methods(item("chat")), ["orchestrator:task:delete"]);
  assert.deepEqual(methods(item("remote")), ["orchestrator:task:delete"]);
  assert.deepEqual(methods(item("chat", "done")), ["orchestrator:task:dismiss", "orchestrator:task:delete"]);
});

test("removing a task that never got a Chat doesn't promise its Chat stays", () => {
  const [remove] = taskQuickActions(item("failed", "needs", null));
  assert.equal(remove?.method, "orchestrator:task:dismiss");
  assert.equal(remove?.confirm.message, "It leaves the list.");
  assert.match(taskQuickActions(item("chat", "done"))[0]!.confirm.message, /Chat stays/);
});

test("every action asks first, naming the task", () => {
  for (const kind of ["deciding", "waiting", "needs-answer", "needs-project", "failed", "chat", "loading", "remote"] as const)
    for (const action of taskQuickActions(item(kind, "done"))) assert.match(action.confirm.title, /Fix the rest timer\?$/);
});
