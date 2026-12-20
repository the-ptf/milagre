import assert from "node:assert/strict";
import test from "node:test";
import { alwaysSteers, followUpSend, queueStatus } from "./queued-messages.mjs";
import { ASSISTANT_TASK_ID } from "./orchestrator.mjs";
import { pendingChatSessionId } from "./chats.mjs";

test("the queue line says when queued messages go", () => {
  assert.equal(queueStatus({ count: 1, held: false, running: true }), "sends when this turn ends");
  assert.equal(queueStatus({ count: 2, held: false, running: true }), "each sends in its own turn, in order, after this one");
  assert.equal(queueStatus({ count: 2, held: true, running: false }), "on hold since the last turn stopped");
  assert.equal(queueStatus({ count: 1, held: false, running: false }), "starting next");
});

test("a send preview finds its Chat once the message waits in that Chat's queue", () => {
  const state = {
    sessions: { 4: { id: 4, queued: [{ id: "q", body: "next", clientMessageId: "c-9", model: "m", provider: "antigravity", queuedAt: 1 }] } },
    messages: [],
  };
  assert.equal(pendingChatSessionId(state, { message: { clientMessageId: "c-9" } }), 4);
  assert.equal(pendingChatSessionId(state, { message: { clientMessageId: "other" } }), null);
});

test("Queue holds a follow-up everywhere except in Angelo's own Chats, which always steer", () => {
  assert.equal(alwaysSteers({ orchestrator: { taskId: ASSISTANT_TASK_ID } }), true);
  assert.equal(alwaysSteers({ orchestrator: { taskId: "task-1" } }), false);
  assert.deepEqual(followUpSend("queue", { provider: "claude" }), { delivery: "queue", queuesFollowUp: true });
  assert.deepEqual(followUpSend("queue", { steers: true, provider: "claude" }), { delivery: undefined, queuesFollowUp: false });
  assert.deepEqual(
    followUpSend("now", { steers: true, provider: "kiro" }),
    { delivery: undefined, queuesFollowUp: true },
    "an agent that can't steer still queues",
  );
  assert.deepEqual(followUpSend("now", { compacting: true, provider: "claude" }), { delivery: undefined, queuesFollowUp: true });
});
