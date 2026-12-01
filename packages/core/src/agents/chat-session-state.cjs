const withoutDraft = ({
  handoverDraft: _handoverDraft,
  resumeTurn: _resumeTurn,
  limitResume: _limitResume,
  limitTurn: _limitTurn,
  suggestion: _suggestion,
  suggestionTurnId: _suggestionTurn,
  ...rest
}) => rest;

function sentMessage({ id, sessionId, body, images, files, brief, request, model }) {
  return {
    id,
    session_id: sessionId,
    body,
    images,
    ...(files.length ? { files } : {}),
    ...(brief !== undefined ? { handoverBrief: brief } : {}),
    context: request.context ?? null,
    ...(request.operationId ? { operationId: request.operationId } : {}),
    role: "user",
    model,
  };
}

function withoutQueued(session, id) {
  const { queued = [], queueHeld: _held, ...rest } = session;
  const left = queued.filter((item) => item.id !== id);
  if (!left.length) return rest;
  return { ...rest, queued: left, ...(session.queueHeld ? { queueHeld: true } : {}) };
}

function withNativeSessions(session, current, parked) {
  const { native_session_id: _current, native_sessions: _parked, ...rest } = session;
  return { ...rest, ...(current ? { native_session_id: current } : {}), ...(Object.keys(parked).length ? { native_sessions: parked } : {}) };
}

module.exports = { withoutDraft, sentMessage, withoutQueued, withNativeSessions };
