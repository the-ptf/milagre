const { projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { removeQueuedEntry } = require("./chat-session-state.cjs");

async function removeFromQueue(host, chatId, id) {
  const projectPath = projectOfKey(chatId);
  const sessionId = sessionIdFromKey(chatId);
  const key = JSON.stringify([chatId, id]);
  const { state } = await host.states.update(
    projectPath,
    (current) => {
      const removal = removeQueuedEntry(current, sessionId, id);
      if (removal.entry) host.pendingRemovals.set(key, { entry: removal.entry, receipt: removal.receipt });
      return removal.state;
    },
    { chats: [sessionId] },
  );
  if (!host.pendingRemovals.has(key)) return false;
  await host.states.flush(projectPath);
  const removal = host.pendingRemovals.get(key);
  if (!removal) return false;
  host.pendingRemovals.delete(key);
  host.broadcast(projectPath, state);
  if (host.sendNext.get(chatId) === id) host.sendNext.delete(chatId);
  const waiter = host.queueWaiters.get(id);
  host.queueWaiters.delete(id);
  if (waiter) waiter({ turnId: null, steered: false, cancelled: true, removed: true });
  host.onQueuedRemoved(chatId, removal.entry, Boolean(waiter), removal.receipt);
  return true;
}

module.exports = { removeFromQueue };
