const { PERMISSION_MODES } = require("./permissions.cjs");

function createModeWrites() {
  const chats = new Map();
  const revisions = new Map();
  const revision = (chatId) => revisions.get(chatId) ?? 0;
  const bump = (chatId) => {
    revisions.set(chatId, revision(chatId) + 1);
    return revision(chatId);
  };
  async function writeMode(chatId, mode, { live, note }) {
    const writes = chats.get(chatId) ?? { seq: 0, open: 0 };
    chats.set(chatId, writes);
    writes.open += 1;
    try {
      let picked = mode;
      if (typeof mode === "function") {
        const landed = writes.seq;
        const seen = revision(chatId);
        picked = await mode(seen);
        if (picked == null || writes.seq !== landed || writes.open !== 1 || revision(chatId) !== seen) return null;
      }
      if (!PERMISSION_MODES.has(picked)) throw new Error(`Unknown permission mode: ${picked}`);
      const seq = ++writes.seq;
      bump(chatId);
      let failure = null;
      try {
        await live(picked);
      } catch (error) {
        failure = error;
      }
      const latest = writes.seq === seq;
      try {
        if (latest) await note(picked);
      } catch (error) {
        failure ??= error;
      }
      if (failure) throw failure;
      return latest ? picked : null;
    } finally {
      writes.open -= 1;
      if (!writes.open) chats.delete(chatId);
    }
  }
  return Object.assign(writeMode, { revision, bump });
}

module.exports = { createModeWrites };
