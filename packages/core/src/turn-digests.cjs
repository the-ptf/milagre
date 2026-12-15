const { createHash } = require("node:crypto");

const MAX_CHATS = 2000;

const digestOf = (text) => createHash("sha256").update(text).digest("base64url");

// Context blocks that Milagre adds to a turn and that the agent keeps in its conversation: each goes out again
// only when its text changed, or after the conversation lost it: compaction, a new native session, another provider,
// an edit that rewinds it. `dependents` lists other per-Chat notes (Documents, where the user typed) that reset
// with them; one with `commit` hears when a turn started, with its prompt.
function createTurnDigests(dependents = () => []) {
  const chats = new Map();
  const nativeIds = new Map();
  const providers = new Map();
  const remember = (chatId) => {
    let kinds = chats.get(chatId);
    if (!kinds) {
      kinds = new Map();
      chats.set(chatId, kinds);
      if (chats.size > MAX_CHATS) chats.delete(chats.keys().next().value);
    }
    return kinds;
  };
  const sent = (chatId, kind, text) => (chats.get(chatId)?.get(kind) ?? "") === (text ? digestOf(text) : "");
  const reset = (chatId) => {
    chats.delete(chatId);
    for (const notes of dependents()) notes.reset(chatId);
  };
  const lostContext = (chatId, event) => {
    if (event.type === "context-compacted" || event.type === "session-reset") return true;
    if (event.type !== "session-started" || !event.nativeId) return false;
    const before = nativeIds.get(chatId);
    nativeIds.set(chatId, event.nativeId);
    if (nativeIds.size > MAX_CHATS) nativeIds.delete(nativeIds.keys().next().value);
    return before !== undefined && before !== event.nativeId;
  };
  return {
    // One turn's blocks: `take` gives the text to send ("" when the agent already has it), `commit` records
    // them once the turn has started.
    turn(chatId, { provider, rewind = false, prompt = "" } = {}) {
      if (rewind || (provider && providers.has(chatId) && providers.get(chatId) !== provider)) reset(chatId);
      const pending = [];
      return {
        take(kind, value, { keepOnEmpty = false } = {}) {
          const text = Array.isArray(value) ? value.filter(Boolean).join("\n\n") : value;
          if (sent(chatId, kind, text) || (!text && keepOnEmpty)) return "";
          pending.push([kind, text]);
          return text;
        },
        skills: {
          has: (file, content) => sent(chatId, `skill:${file}`, content),
          add: (file, content) => pending.push([`skill:${file}`, content]),
        },
        commit() {
          for (const [kind, text] of pending) remember(chatId).set(kind, text ? digestOf(text) : "");
          if (provider) providers.set(chatId, provider);
          if (providers.size > MAX_CHATS) providers.delete(providers.keys().next().value);
          for (const notes of dependents()) notes.commit?.(chatId, prompt);
        },
      };
    },
    observe(chatId, event) {
      if (lostContext(chatId, event)) reset(chatId);
    },
    reset,
  };
}

module.exports = { createTurnDigests };
