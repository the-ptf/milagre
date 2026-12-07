const { projectOfKey } = require("@milagre/shared/agent-runs");
const { NEGOTIATION_ROUNDS } = require("@milagre/shared/limits");
const { neutralizeTags } = require("@milagre/shared/untrusted-text");

function delegationPrompt(delegation) {
  const source = delegation.hosted
    ? `another Chat, on the computer ${delegation.from_computer} (not the user)`
    : projectOfKey(delegation.from_chat) !== projectOfKey(delegation.to_chat)
      ? `another Chat in Project ${delegation.from_label.split(" / ")[0]} (not the user)`
      : "another Chat (not the user)";
  return [
    `Delegation from ${delegation.from_label}, ${source}:`,
    neutralizeTags(delegation.message),
    delegation.negotiation_id
      ? `This is round ${delegation.round} of a Negotiation (up to ${NEGOTIATION_ROUNDS}). Work out your side, then give your position in your final reply: it goes back as the Delegation report and starts their next move. Call conclude_negotiation(summary) once you both agree.`
      : "Carry it out in this Worktree. Your final reply goes back to that Chat as the Delegation report, so end with what you did.",
  ].join("\n\n");
}

/** What the receiving Chat's queue holds for a Delegation: its message, its prompt and, for a new Chat, the agent it starts on. */
function delegationItem(delegation) {
  return {
    kind: "delegation",
    delegationId: delegation.id,
    negotiationId: delegation.negotiation_id,
    ...(delegation.hosted ? { mode: delegation.mode } : {}),
    ...(delegation.agent ? { agent: delegation.agent } : {}),
    body: delegation.message,
    prompt: delegationPrompt(delegation),
    context: {
      kind: "delegation",
      delegationId: delegation.id,
      from: delegation.from_chat,
      fromLabel: delegation.from_label,
      ...(delegation.negotiation_id ? { negotiation: { id: delegation.negotiation_id, round: delegation.round } } : {}),
    },
  };
}

/**
 * The provider, model and effort a Delegation's new Chat starts on, when the delegating agent named a provider; null when
 * it didn't, so the Chat takes the delegating Chat's. `resolve` checks the choice against the receiving computer's models.
 */
async function newChatAgent({ chat, provider, model }, resolve) {
  if (!provider && !model) return null;
  if (chat !== "new") throw new Error('provider and model are for a new Chat (chat "new"); an existing Chat keeps its own.');
  if (!provider) throw new Error("Name the provider along with the model.");
  return resolve({ provider, ...(model ? { model } : {}) });
}

module.exports = { delegationItem, newChatAgent };
