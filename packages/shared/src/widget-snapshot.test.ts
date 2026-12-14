import assert from "node:assert/strict";
import test from "node:test";
import type { AgentRun } from "./agent-runs.mjs";
import type { AgentSession, QuestionRequest } from "./model.ts";
import { newChatLink, widgetSnapshot, type WidgetSource } from "./widget-snapshot.ts";

const MINUTE = 60_000;
const NOW = 100 * MINUTE + 1234;

const chat = (id: number, extra: Partial<AgentSession> = {}): AgentSession => ({
  id,
  worktree_id: 1,
  agent_name: "claude",
  status: "Stopped",
  provider: "claude",
  title: `Chat ${id}`,
  summary: { count: 2, lastAt: id * MINUTE },
  ...extra,
});
const run = (extra: Partial<AgentRun> = {}): AgentRun => ({
  text: "secret reply text",
  model: "m",
  steps: [],
  approvals: [],
  questions: [],
  answered: {},
  ...extra,
});
const question = { requestId: "r", questions: [] } as unknown as QuestionRequest;

function source(extra: Partial<WidgetSource> = {}): WidgetSource {
  return {
    id: "host-a",
    name: "Studio",
    online: true,
    seenAt: NOW - 30_000,
    projects: [
      {
        path: "/code/app",
        name: "app",
        state: {
          worktrees: {
            1: { id: 1, project_id: 1, path: "/code/app", name: "main", diff: { added: 4, removed: 1 } },
            2: { id: 2, project_id: 1, path: "/wt/feature", name: "feature" },
          },
          sessions: {
            1: chat(1),
            2: chat(2, { worktree_id: 2 }),
            3: chat(3, { summary: { count: 1, lastAt: 3 * MINUTE, lastOutcome: "completed" } }),
            4: chat(4, { archived: true }),
          },
        },
        runs: { "/code/app#1": run({ startedAt: 90 * MINUTE }), "/code/app#2": run({ startedAt: 80 * MINUTE, questions: [question] }) },
      },
    ],
    ...extra,
  };
}

test("lists running Chats newest first and Chats that need you oldest first, with links that open them", () => {
  const snapshot = widgetSnapshot([source()], { now: NOW, hideTitles: false });
  assert.deepEqual(
    snapshot.running.map((item) => [item.title, item.status, item.branch, item.provider, item.since]),
    [["Chat 1", "running", "main", "Claude", 90 * MINUTE]],
  );
  assert.deepEqual(
    snapshot.needsYou.map((item) => [item.title, item.status, item.branch]),
    [["Chat 2", "needs-you", "feature"]],
  );
  assert.equal(snapshot.running[0]?.url, "milagre://chat?project=%2Fcode%2Fapp&id=1&computer=Studio");
  assert.deepEqual(snapshot.computers, [{ id: "host-a", name: "Studio", online: true, seenAt: 99 * MINUTE, running: 1, needsYou: 1 }]);
  assert.equal(snapshot.updatedAt, 100 * MINUTE);
});

test("a Worktree takes the status of its most urgent Chat and opens its newest one", () => {
  const snapshot = widgetSnapshot([source()], { now: NOW, hideTitles: false });
  const byBranch = Object.fromEntries(snapshot.worktrees.map((item) => [item.branch, item]));
  assert.equal(byBranch.main?.status, "running");
  assert.deepEqual([byBranch.main?.added, byBranch.main?.removed], [4, 1]);
  assert.equal(byBranch.main?.url, "milagre://chat?project=%2Fcode%2Fapp&id=1&computer=Studio");
  assert.equal(byBranch.feature?.status, "needs-you");
  assert.deepEqual(
    snapshot.worktrees.map((item) => item.branch),
    ["main", "feature"],
  );
});

test("a finished Chat marks its Worktree done, and an empty Worktree opens a new Chat in it", () => {
  const base = source();
  const project = base.projects[0]!;
  const snapshot = widgetSnapshot(
    [
      {
        ...base,
        projects: [
          {
            ...project,
            runs: {},
            state: { ...project.state, sessions: { 3: chat(3, { summary: { count: 1, lastAt: 3 * MINUTE, lastOutcome: "completed" } }) } },
          },
        ],
      },
    ],
    { now: NOW, hideTitles: false },
  );
  const byBranch = Object.fromEntries(snapshot.worktrees.map((item) => [item.branch, item]));
  assert.equal(byBranch.main?.status, "done");
  assert.equal(byBranch.feature?.status, "idle");
  assert.equal(byBranch.feature?.url, newChatLink({ computerId: "host-a", projectPath: "/code/app", worktreeId: 2 }));
  assert.equal(byBranch.feature?.url, "milagre://new-chat?computer=host-a&project=%2Fcode%2Fapp&worktree=2");
});

test("hiding titles leaves no Chat title in the snapshot, and no reply text is ever written", () => {
  const text = JSON.stringify(widgetSnapshot([source()], { now: NOW, hideTitles: true }));
  assert.doesNotMatch(text, /Chat \d/);
  assert.doesNotMatch(text, /secret reply text/);
  assert.match(text, /"hideTitles":true/);
});

test("an offline computer keeps its last state, and computers sort by their latest activity", () => {
  const quiet = { id: "host-b", name: "Laptop", online: false, seenAt: 10 * MINUTE, projects: [] };
  const snapshot = widgetSnapshot([quiet, source()], { now: NOW, hideTitles: false });
  assert.deepEqual(
    snapshot.computers.map((item) => [item.name, item.online, item.seenAt]),
    [
      ["Studio", true, 99 * MINUTE],
      ["Laptop", false, 10 * MINUTE],
    ],
  );
  assert.deepEqual(
    snapshot.projects.map((item) => [item.name, item.url]),
    [["app", "milagre://new-chat?computer=host-a&project=%2Fcode%2Fapp"]],
  );
});
