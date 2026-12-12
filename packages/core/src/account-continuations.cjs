const { PROVIDERS } = require("@milagre/shared/providers");
const { chatKey } = require("@milagre/shared/agent-runs");
const { withoutLimitResume } = require("./agents/chat-session-state.cjs");

function cancellationTargets(state, key, provider, preserveChat) {
  return Object.values(state?.sessions ?? {})
    .filter(
      (session) =>
        chatKey(key, session.id) !== preserveChat &&
        (session.limitResume?.provider === provider || (session.limitTurn?.provider === provider && session.limitTurn.automatic !== false)),
    )
    .map((session) => ({ sessionId: session.id, provider, sendId: session.limitResume?.sendId, sourceMessageId: session.limitTurn?.sourceMessageId }));
}

function applyCancellations(state, targets) {
  let sessions = state.sessions;
  for (const { sessionId, provider, sendId, sourceMessageId } of targets) {
    const current = sessions[sessionId];
    if (
      !current ||
      (current.limitResume?.provider ?? current.limitTurn?.provider) !== provider ||
      current.limitResume?.sendId !== sendId ||
      current.limitTurn?.sourceMessageId !== sourceMessageId
    )
      continue;
    const next = withoutLimitResume(current);
    if (next === current) continue;
    if (sessions === state.sessions) sessions = { ...state.sessions };
    sessions[sessionId] = next;
  }
  return sessions === state.sessions ? state : { ...state, sessions };
}

function withCancellations(saved, key, targets) {
  if (!targets.length) return saved;
  const previous = saved.cancellations?.[key] ?? [];
  const combined = previous.concat(
    targets.filter(
      (item) =>
        !previous.some(
          (old) =>
            old.sessionId === item.sessionId && old.provider === item.provider && old.sendId === item.sendId && old.sourceMessageId === item.sourceMessageId,
        ),
    ),
  );
  return { ...saved, cancellations: { ...saved.cancellations, [key]: combined } };
}

function readCancellations(records = {}, validScope) {
  if (!records || typeof records !== "object" || Array.isArray(records)) throw Error("Invalid account cancellations");
  for (const [scope, targets] of Object.entries(records)) {
    validScope(scope);
    if (
      !Array.isArray(targets) ||
      !targets.length ||
      targets.some(
        (target) =>
          !Number.isSafeInteger(target?.sessionId) ||
          target.sessionId < 1 ||
          !PROVIDERS.includes(target.provider) ||
          (target.sendId !== undefined && typeof target.sendId !== "string") ||
          (target.sourceMessageId !== undefined && !Number.isSafeInteger(target.sourceMessageId)) ||
          (!target.sendId && !target.sourceMessageId),
      )
    )
      throw Error("Invalid account cancellation target");
  }
  return records;
}

function createCancellationCleanup(accounts, scopeStates, chats) {
  const active = new Map();
  async function save(key) {
    try {
      let targets;
      while ((targets = accounts.cancellations()[key])?.length) {
        const update = await scopeStates.update(key, (latest) => applyCancellations(latest, targets), { chats: [] });
        if (update.changed) chats.broadcast(key, update.state);
        await scopeStates.flush(key);
        if (accounts.cancellations()[key] === targets) accounts.acknowledgeCancellations(key);
      }
    } catch (error) {
      console.warn("Milagre will retry saving canceled account continuations:", key, error.message);
    } finally {
      active.delete(key);
    }
  }
  function finish(key) {
    if (!active.has(key) && accounts.cancellations()[key]?.length)
      active.set(
        key,
        Promise.resolve().then(() => save(key)),
      );
    return active.get(key);
  }
  return {
    finish,
    retry() {
      for (const key of Object.keys(accounts.cancellations())) finish(key);
    },
    drain: () => Promise.all(active.values()),
  };
}

module.exports = { cancellationTargets, createCancellationCleanup, withCancellations, readCancellations };
