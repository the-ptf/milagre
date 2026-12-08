const { projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");

const createExistingChat = (scopeStates) => (action) => async (chatId) => {
  const states = scopeStates(),
    scope = projectOfKey(chatId),
    id = sessionIdFromKey(chatId);
  if (!scope || !Number.isSafeInteger(id) || id < 1 || !states.has(scope) || !(await states.get(scope)).sessions[id])
    throw new Error(`Open an existing Chat before ${action}.`);
};

module.exports = { createExistingChat };
