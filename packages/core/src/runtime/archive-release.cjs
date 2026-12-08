const { isLinkScopeKey, scopeFromKey } = require("@milagre/shared/chat-scopes");

function createArchiveAndRelease({ archiveChat, chats, scopeStates, linkRuntime }) {
  const retiring = new Set();
  const releasing = new Map();
  function inReleaseOrder(scope, work) {
    const next = (releasing.get(scope) ?? Promise.resolve()).then(work);
    const settled = next.catch(() => {});
    releasing.set(scope, settled);
    void settled.then(() => releasing.get(scope) === settled && releasing.delete(scope));
    return next;
  }
  async function releaseLinkChat(scope, sessionId, borrowedOnly) {
    const running = (id) => Boolean(chats.runs[`${scope}#${id}`]) || retiring.has(`${scope}#${id}`);
    await linkRuntime()
      .releaseChat(scopeFromKey(scope).linkId, sessionId, { borrowedOnly, running })
      .catch((error) => console.warn("Milagre kept an archived Chat's Link Worktrees:", error.message));
  }
  async function archiveAndRelease(scope, sessionId, patch, { done = false } = {}) {
    const key = `${scope}#${sessionId}`;
    retiring.add(key);
    const archived = await archiveChat(scope, sessionId, patch).catch((error) => {
      retiring.delete(key);
      throw error;
    });
    const released = Promise.resolve(archived?.stopped).then(
      async () => {
        retiring.delete(key);
        if (!isLinkScopeKey(scope)) return true;
        await inReleaseOrder(scope, async () => {
          const { sessions } = await scopeStates.get(scope);
          if (sessions[sessionId]?.archived) await releaseLinkChat(scope, sessionId, !done);
          for (const borrower of Object.values(sessions))
            if (borrower.id !== sessionId && borrower.archived && borrower.worktrees?.some((member) => member.borrowed))
              await releaseLinkChat(scope, borrower.id, true);
        });
        return true;
      },
      (error) => (console.warn("Milagre kept an archived Chat's Worktrees because it didn't stop:", error.message), false),
    );
    return { archived, released };
  }
  return { archiveAndRelease, inReleaseOrder };
}

module.exports = { createArchiveAndRelease };
