const { chatKey } = require("@milagre/shared/agent-runs");

/**
 * Tracks each send under way: in `pendingSends` by Project and client message id (`sendStatus` waits on it), and by Chat
 * for `sending(chatId)`, true from a send's call until its turn starts or queues. `hold(chatIds)` makes every later send to
 * those Chats wait, still counted as sending, until the returned release runs: a Worktree retiring holds its Chats' sends.
 * `taskGate` gives a new task its undo capture's gate, and a turn that captures nothing (a steer, `/compact`) the gate of
 * the Chat's last task while it is pending, since a steer can reach the agent before the task's own start does.
 */
function createTurnHolds(pendingSends, beforeTask = async () => null) {
  const holds = new Map();
  const taskGates = new Map();
  const sendingChats = new Map();
  const count = (chatId, by) => {
    const left = (sendingChats.get(chatId) ?? 0) + by;
    if (left > 0) sendingChats.set(chatId, left);
    else sendingChats.delete(chatId);
  };
  async function waitForRelease(chatId) {
    for (let held = holds.get(chatId); held; held = holds.get(chatId)) await held;
  }
  return {
    hold(chatIds) {
      let release;
      const held = new Promise((resolve) => (release = resolve));
      for (const chatId of chatIds) holds.set(chatId, held);
      return () => {
        for (const chatId of chatIds) if (holds.get(chatId) === held) holds.delete(chatId);
        release();
      };
    },
    sending: (chatId) => sendingChats.has(chatId),
    async taskGate(newTask, request) {
      const { chatId } = request;
      if (!newTask) return { toolGate: taskGates.get(chatId) ?? null };
      const toolGate = (await beforeTask(request))?.toolGate ?? null;
      if (toolGate) {
        taskGates.set(chatId, toolGate);
        void toolGate.then(() => taskGates.get(chatId) === toolGate && taskGates.delete(chatId));
      }
      return { toolGate };
    },
    async send(request, start) {
      const key = JSON.stringify([request.projectPath, request.clientMessageId]);
      const chatId = request.sessionId == null ? null : chatKey(request.projectPath, request.sessionId);
      const pending = pendingSends.get(key) ?? new Set();
      if (chatId) count(chatId, 1);
      const turn = (async () => {
        if (chatId && holds.has(chatId)) await waitForRelease(chatId);
        return start();
      })();
      pendingSends.set(key, pending.add(turn));
      try {
        return await turn;
      } finally {
        pending.delete(turn);
        if (!pending.size) pendingSends.delete(key);
        if (chatId) count(chatId, -1);
      }
    },
  };
}

async function waitFor(condition, timeoutMs, message) {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error(message);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

module.exports = { createTurnHolds, waitFor };
