import { test } from "node:test";
import assert from "node:assert/strict";
import type { AgentRun } from "@milagre/shared/agent-runs";
import type { AgentSession } from "@milagre/shared/model";
import type { OrchestratorTask } from "@milagre/shared/orchestrator";
import { ANSWER_HOLD_MS, answerKey, createAnswers, waitingKeys, withAnswers } from "./orchestrator-answers.ts";
import { boardCounts, boardItem, columnItems } from "./orchestrator-board.ts";

const task = (patch: Partial<OrchestratorTask> = {}) =>
  ({
    id: "t1",
    title: "Fix the rest timer",
    projectPath: "/code/gym",
    sessionId: null,
    state: "needs-answer",
    question: { text: "Should it follow the phone's setting?", options: [{ label: "Yes", description: "" }] },
    reason: { project: null, role: null, account: null, computer: null },
    outcome: "pull-request",
    createdAt: 1000,
    ...patch,
  }) as OrchestratorTask;
const asksTask = () => boardItem(task(), undefined, null, 0);
const question = { requestId: "q1", questions: [{ id: "0", header: "", question: "Which sender domain?", options: [], multiSelect: false }] };
const asksChat = () =>
  boardItem(
    task({ id: "t2", state: "started", question: null, sessionId: 4 }),
    {
      chat: { id: 4, worktree_id: 1, agent_name: "claude", status: "idle" } as unknown as AgentSession,
      run: { text: "", model: "x", steps: [], approvals: [], questions: [question], answered: {} } as unknown as AgentRun,
    },
    null,
    0,
  );

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

test("an answer leaves Needs you on every list at once, before its computer replies", () => {
  const answers = createAnswers(() => 0);
  const items = [asksTask(), asksChat()];
  assert.equal(boardCounts(items).needs, 2);
  const reply = deferred<unknown>();
  void answers.send(answerKey(items[0]!), () => reply.promise);
  void answers.send(answerKey(items[1]!), () => reply.promise);
  const shown = withAnswers(items, answers.get());
  assert.deepEqual(columnItems(shown, "needs"), []);
  assert.equal(boardCounts(shown).needs, 0, "the pinned row's Answer pill counts from these");
  assert.deepEqual(
    columnItems(shown, "running").map((item) => [item.task.id, item.mark, item.ask, item.detail]),
    [
      ["t1", "running", null, "Sending your answer…"],
      ["t2", "running", null, "Sending your answer…"],
    ],
  );
});

test("a failed answer puts the card back in Needs you with why", async () => {
  const answers = createAnswers(() => 0);
  const item = asksTask();
  const reply = deferred<unknown>();
  const sent = answers.send(answerKey(item), () => reply.promise);
  assert.equal(columnItems(withAnswers([item], answers.get()), "needs").length, 0);
  reply.reject(new Error("Reconnect to answer it."));
  assert.equal(await sent, "Reconnect to answer it.");
  assert.deepEqual(columnItems(withAnswers([item], answers.get()), "needs"), [item]);
  assert.equal(answers.get().errors.get(answerKey(item)), "Reconnect to answer it.");
  assert.equal(await answers.send(answerKey(item), async () => false), "This is no longer waiting.");
  assert.equal(columnItems(withAnswers([item], answers.get()), "needs").length, 1);
});

test("answering again clears the last failure", async () => {
  const answers = createAnswers(() => 0);
  const key = answerKey(asksTask());
  await answers.send(key, () => Promise.reject(new Error("offline")));
  const reply = deferred<unknown>();
  void answers.send(key, () => reply.promise);
  assert.equal(answers.get().errors.has(key), false);
});

test("a sent answer holds the card until its computer stops listing it, then forgets it", async () => {
  let now = 0;
  const answers = createAnswers(() => now);
  const item = asksTask();
  assert.equal(await answers.send(answerKey(item), async () => ({ id: "t1" })), null);
  answers.confirm(waitingKeys([item]));
  assert.equal(withAnswers([item], answers.get())[0]!.detail, "Answered", "the computer hasn't caught up yet");
  answers.confirm(waitingKeys([boardItem(task({ state: "routing", question: null }), undefined, null, 0)]));
  assert.equal(answers.get().marks.size, 0);
  assert.deepEqual(columnItems(withAnswers([item], answers.get()), "needs"), [item], "a new question on it shows again");

  await answers.send(answerKey(item), async () => true);
  now = ANSWER_HOLD_MS + 1;
  answers.confirm(waitingKeys([item]));
  assert.equal(answers.get().marks.size, 0, "a computer that never clears it doesn't hide it forever");
});

test("a card still sending is never forgotten, whatever the list says", () => {
  const answers = createAnswers(() => 0);
  const item = asksChat();
  void answers.send(answerKey(item), () => new Promise(() => {}));
  answers.confirm(new Set());
  assert.equal(answers.get().marks.get(answerKey(item))?.state, "sending");
});

test("a new question in the same Chat has its own key, so answering the last one never hides it", () => {
  const item = asksChat();
  assert.equal(answerKey(item), "t2:q1");
  assert.equal(answerKey(asksTask()), "t1:needs-answer");
});
