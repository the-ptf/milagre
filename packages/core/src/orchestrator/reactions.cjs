const { isReactionEmoji, withReaction } = require("@milagre/shared/orchestrator-reactions");

/**
 * Puts `by`'s emoji on a message in Angelo's conversation, replacing the one it had; null takes it off. Only the owner's
 * and Angelo's own saved messages take reactions. Returns the message as saved, or null when it can't take one.
 */
function reactToMessage(store, messageId, by, emoji, at) {
  if (emoji !== null && !isReactionEmoji(emoji)) return null;
  const message = store.read().messages.find((entry) => entry.id === messageId);
  if (!message || message.role === "event") return null;
  store.updateMessage(messageId, (current) => ({ reactions: withReaction(current.reactions, by, emoji, at) }));
  return store.read().messages.find((entry) => entry.id === messageId) ?? null;
}

/** The owner's reaction from the apps or an agent: an error says why it didn't land. */
function ownerReaction(store, messageId, emoji, at) {
  if (emoji !== null && !isReactionEmoji(emoji)) throw new Error("A reaction is one emoji.");
  const message = reactToMessage(store, messageId, "user", emoji, at);
  if (!message) throw new Error("That message can't take a reaction.");
  return message;
}

/** Angelo's own reaction rides along with its turn: one that fails to save never stops the reply or the task. */
function reactQuietly(store, messageId, emoji, at) {
  try {
    reactToMessage(store, messageId, "bot", emoji, at);
  } catch (error) {
    console.warn("[orchestrator] couldn't save Angelo's reaction:", error.message);
  }
}

module.exports = { reactToMessage, ownerReaction, reactQuietly };
