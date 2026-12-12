const { PERMISSION_MODES } = require("./permissions.cjs");

function createModeWrites() {
  const open = new Map();
  const revisions = new Map();
  const revision = (chatId) => revisions.get(chatId) ?? 0;
  const bump = (chatId) => {
    revisions.set(chatId, revision(chatId) + 1);
    return revision(chatId);
  };
  async function writeMode(chatId, mode, { live, note }) {
    open.set(chatId, (open.get(chatId) ?? 0) + 1);
    try {
      let picked = mode;
      if (typeof mode === "function") {
        const seen = revision(chatId);
        picked = await mode(seen);
        if (picked == null || open.get(chatId) !== 1 || revision(chatId) !== seen) return null;
      }
      if (!PERMISSION_MODES.has(picked)) throw new Error(`Unknown permission mode: ${picked}`);
      const committed = bump(chatId);
      const latest = () => revision(chatId) === committed;
      let failure = null;
      try {
        await live(picked);
      } catch (error) {
        failure = error;
      }
      try {
        if (latest()) await note(picked, latest);
      } catch (error) {
        failure ??= error;
      }
      if (failure) throw failure;
      return latest() ? picked : null;
    } finally {
      open.set(chatId, open.get(chatId) - 1);
      if (!open.get(chatId)) open.delete(chatId);
    }
  }
  return Object.assign(writeMode, { revision, bump, pending: (chatId) => open.has(chatId) });
}

module.exports = { createModeWrites };
