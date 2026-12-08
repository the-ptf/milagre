const { PERMISSION_MODES } = require("./permissions.cjs");

function createModeWrites() {
  const chats = new Map();
  return async function writeMode(chatId, mode, { live, note }) {
    const writes = chats.get(chatId) ?? { seq: 0, open: 0 };
    chats.set(chatId, writes);
    writes.open += 1;
    try {
      let picked = mode;
      if (typeof mode === "function") {
        const landed = writes.seq;
        picked = await mode();
        if (picked == null || writes.seq !== landed || writes.open !== 1) return null;
      }
      if (!PERMISSION_MODES.has(picked)) throw new Error(`Unknown permission mode: ${picked}`);
      const seq = ++writes.seq;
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
  };
}

module.exports = { createModeWrites };
