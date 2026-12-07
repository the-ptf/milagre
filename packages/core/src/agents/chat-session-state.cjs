const { randomUUID } = require("node:crypto");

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

const turnOptions = ({ permissionMode, effort, ultracode, fastMode, replies, tldrEnabled }) => ({
  permissionMode,
  effort,
  ultracode,
  fastMode,
  replies,
  tldrEnabled,
});

function queueEntry(request, { images, provider, queuedAt }) {
  if (request.noQueue) throw Object.assign(new Error("This Chat is busy and this message can't wait in its queue."), { queueRefused: true });
  const { body, files = [], model } = request;
  return {
    id: randomUUID(),
    body,
    ...(images.length ? { images } : {}),
    ...(files.length ? { files } : {}),
    ...(request.context ? { context: request.context } : {}),
    model,
    provider,
    queuedAt,
    ...(typeof request.clientMessageId === "string" ? { clientMessageId: request.clientMessageId } : {}),
    ...(request.operationId ? { operationId: request.operationId } : {}),
    ...(request.prompt !== undefined && request.prompt !== body ? { prompt: request.prompt } : {}),
    turn: turnOptions(request),
  };
}

const SEND_ROLLBACK_FIELDS = Object.freeze([
  "provider",
  "permissionMode",
  "titlePending",
  "handoverDraft",
  "resumeTurn",
  "limitResume",
  "limitTurn",
  "native_session_id",
  "native_sessions",
  "queued",
  "queueHeld",
]);

module.exports = { withoutDraft, sentMessage, withoutQueued, withNativeSessions, turnOptions, queueEntry, SEND_ROLLBACK_FIELDS };
