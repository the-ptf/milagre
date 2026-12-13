const { projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { asleepAbove, wakesSnoozed } = require("@milagre/shared/snooze");
const { patchSession } = require("@milagre/shared/project-edits");

/**
 * Waking snoozed Chats. A subchat sleeps with its snoozed main Chat (it leaves the sidebar with it), so when a subchat needs
 * the user, the Chats above it wake too; the timer and the user's own message wake only the Chat itself.
 */
function createSnoozeWake({ scopeStates, heldState, editProject, needsUserAt }) {
  function familyAskedSince(projectPath, sessionId, receivedAt) {
    const asked = (id) => (needsUserAt.get(`${projectPath}#${id}`) ?? 0) > receivedAt;
    if (asked(sessionId)) return true;
    const sessions = heldState(projectPath)?.sessions ?? {};
    const parentOf = (id) => sessions[id]?.parent;
    return Object.values(sessions).some((session) => asked(session.id) && asleepAbove(session.id, parentOf, (id) => id === Number(sessionId)).length > 0);
  }
  function snoozedToWake(sessions, sessionId, family) {
    const own = sessions?.[sessionId]?.snoozed_until ? [sessionId] : [];
    if (!family || !sessions) return own;
    return [
      ...own,
      ...asleepAbove(
        sessionId,
        (id) => sessions[id]?.parent,
        (id) => Boolean(sessions[id]?.snoozed_until),
      ),
    ];
  }
  async function wakeSnoozedChat(projectPath, sessionId, { due = false, byUser = false } = {}) {
    const family = !due && !byUser;
    if (!scopeStates.has(projectPath) || !snoozedToWake(heldState(projectPath)?.sessions, sessionId, family).length) return false;
    let woke = false;
    await editProject(
      projectPath,
      (state) => {
        let next = state;
        for (const id of snoozedToWake(state.sessions, sessionId, family)) {
          if (due && state.sessions[id].snoozed_until > Date.now()) continue;
          woke = true;
          next = patchSession(next, id, byUser ? { snoozed_until: undefined } : { snoozed_until: undefined, unread: true });
        }
        return next;
      },
      { chats: [] },
    );
    return woke;
  }
  return { familyAskedSince, wakeSnoozedChat };
}

function createAttention(wake) {
  const needsUserAt = new Map();
  let count = 0;
  function mark(chatId) {
    needsUserAt.delete(chatId);
    needsUserAt.set(chatId, ++count);
    if (needsUserAt.size > 500) needsUserAt.delete(needsUserAt.keys().next().value);
    void wake(projectOfKey(chatId), sessionIdFromKey(chatId)).catch((error) => console.warn("Milagre couldn't wake a snoozed Chat:", error.message));
  }
  return {
    needsUserAt,
    count: () => count,
    observe(chatId, event, origin) {
      if (!wakesSnoozed(event)) return;
      mark(chatId);
      if (origin && origin !== chatId) mark(origin);
    },
  };
}

module.exports = { createSnoozeWake, createAttention };
