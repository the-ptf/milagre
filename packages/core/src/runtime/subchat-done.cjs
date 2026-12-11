const { projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { computerOfKey, LOCAL_COMPUTER } = require("@milagre/shared/chat-scopes");

/**
 * A Subchat moves to Done by itself once the Delegation it was handling finishes, and leaves Done when another
 * Delegation reaches it. One that still runs, has work queued, keeps a Heartbeat or was never nested stays as it is.
 */
function createSubchatDone({ heldState, chats, routines, patchChat }) {
  const sessionOf = (key) => (computerOfKey(key) === LOCAL_COMPUTER ? heldState(projectOfKey(key))?.sessions?.[sessionIdFromKey(key)] : undefined);
  const beats = (key) =>
    routines()
      .list()
      .routines.some((routine) => routine.enabled && routine.target?.kind === "chat" && routine.target.chatId === key);
  async function finished(key) {
    const session = sessionOf(key);
    if (session?.parent === undefined || session.archived || session.done_at || session.readOnlyReason || session.queued?.length) return false;
    if (chats.runs[key] || chats.startingTurns?.has(key) || beats(key)) return false;
    await patchChat(projectOfKey(key), sessionIdFromKey(key), { done: true });
    return true;
  }
  async function reached(key) {
    if (sessionOf(key)?.done_at) await patchChat(projectOfKey(key), sessionIdFromKey(key), { done: false });
  }
  const warn = (what) => (error) => console.warn(`Milagre couldn't ${what}:`, error.message);
  return {
    finished: (key) => finished(key).catch(warn("move a finished Subchat to Done")),
    reached: (key) => reached(key).catch(warn("reopen a Done Chat for a Delegation")),
  };
}

module.exports = { createSubchatDone };
