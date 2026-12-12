import { test } from "node:test";
import assert from "node:assert/strict";
import type { OrchestratorMessage, OrchestratorTask } from "@milagre/shared/orchestrator";
import { threadRows } from "@milagre/shared/orchestrator-thread";
import type { BoardItem } from "./orchestrator-board.ts";
import { entryOf, sameEntry, THREAD_PAGE, threadEntries, windowAt, windowStart } from "./orchestrator-thread-window.ts";

const message = (n: number, patch: Partial<OrchestratorMessage> = {}): OrchestratorMessage => ({
  id: `m${n}`,
  role: n % 2 ? "bot" : "user",
  kind: "text",
  text: `Message ${n}`,
  at: n * 1000,
  taskId: null,
  images: 0,
  pending: false,
  brief: null,
  replyTo: null,
  ...patch,
});
const thread = (count: number) => Array.from({ length: count }, (_, n) => message(n + 1));
const entries = (messages: OrchestratorMessage[], tasks: OrchestratorTask[] = [], items: BoardItem[] = []) =>
  threadEntries(threadRows(messages, 0), messages, tasks, new Map(items.map((item) => [item.task.id, item])));

test("a long thread mounts its newest rows and grows from the row it was told to start at", () => {
  const rows = entries(thread(100));
  assert.equal(windowStart(rows, null), rows.length - THREAD_PAGE);
  const from = windowAt(rows, 10);
  assert.equal(windowStart(rows, from), 10);
  const longer = entries([...thread(100), message(101)]);
  assert.equal(windowStart(longer, from), 10, "a new message adds a row at the end and keeps the top where it was");
  const trimmed = entries(thread(100).slice(20));
  assert.equal(windowStart(trimmed, from), 10, "a top row the host dropped keeps the window at its index");
  assert.equal(windowStart(entries(thread(5)), null), 0);
});

test("a quoted message above the mounted rows is found by its row", () => {
  const rows = entries(thread(40));
  assert.equal(rows[entryOf(rows, "m3")]?.row.key, "m3");
  assert.equal(entryOf(rows, "gone"), -1);
});

test("rows read again from the same data are the same, and a row whose task changed is not", () => {
  const task = { id: "t1", title: "Fix it", state: "started", createdAt: 1 } as OrchestratorTask;
  const item = { task, column: "running", detail: "Working" } as BoardItem;
  const messages = [...thread(3), message(4, { role: "bot", taskId: "t1", brief: null })];
  const before = entries(messages, [task], [item]);
  const again = entries([...messages], [task], [item]);
  assert.ok(before.every((entry, at) => sameEntry(entry, again[at]!)));
  const moved = entries(messages, [task], [{ ...item, detail: "Done" }]);
  const at = (key: string) => before.findIndex((entry) => entry.row.key === key);
  assert.equal(sameEntry(before[at("m4")]!, moved[at("m4")]!), false);
  assert.ok(sameEntry(before[at("m3")]!, moved[at("m3")]!));
});

test("a reply's choices stay open until the owner sends something after it", () => {
  const asking = message(3, { role: "bot", text: "Which PRs?", choices: ["Tasks you started", "All PRs"] });
  const open = entries([message(1), message(2, { role: "user" }), asking]);
  const row = (rows: ReturnType<typeof entries>) => rows.find((entry) => entry.row.key === "m3")!;
  assert.equal(row(open).open, true);
  const answered = entries([message(1), message(2, { role: "user" }), asking, message(4, { role: "user", text: "All PRs" })]);
  assert.equal(row(answered).open, false);
  assert.equal(row(entries([asking, message(4, { role: "user", call: "call-1", text: "All PRs" })])).open, false);
  assert.equal(sameEntry(row(open), { ...row(open), open: false }), false);
  const call = [message(2, { role: "user", call: "c1" }), asking];
  assert.equal(row(entries(call)).open, true);
  assert.equal(
    entries([...call, message(4, { role: "user", call: "c1" })]).some((entry) => entry.row.key === asking.id),
    false,
  );
});
