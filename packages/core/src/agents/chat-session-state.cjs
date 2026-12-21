const { ASSISTANT_TASK_ID } = require("@milagre/shared/orchestrator");
const { alwaysSteers } = require("@milagre/shared/queued-messages");
const { providerCapabilities } = require("@milagre/shared/provider-capabilities");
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

function sessionForSend(session, request, flight, messageId, dividerId) {
  if (request.context?.kind === "compaction") return session;
  const next = withoutDraft(session);
  if (request.limitResumeId && flight?.sendId === request.limitResumeId) return { ...next, ...flight.stage(messageId, dividerId) };
  return next;
}

function withLimitFields(state, sessionId, fields) {
  const session = state.sessions[sessionId];
  const next = { ...session };
  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) delete next[name];
    else next[name] = value;
  }
  return { ...state, sessions: { ...state.sessions, [sessionId]: next } };
}
function cancelledLimitState(state, sessionId, retiring) {
  const session = state.sessions[sessionId];
  if (!retiring) {
    const next = withoutLimitResume(session);
    return next === session ? state : { ...state, sessions: { ...state.sessions, [sessionId]: next } };
  }
  const hold = session?.queued?.length && !session.queueHeld;
  if (!hold && !session?.limitResume && !session?.limitTurn) return state;
  return withLimitFields(state, sessionId, { limitResume: undefined, limitTurn: undefined, ...(hold ? { queueHeld: true } : {}) });
}

function withoutLimitResume(session) {
  if (!session || (!session.limitResume && (!session.limitTurn || session.limitTurn.automatic === false))) return session;
  const { limitResume: _pending, ...rest } = session;
  return session.limitTurn ? { ...rest, limitTurn: { ...session.limitTurn, automatic: false } } : rest;
}
function duplicateSend(message) {
  return { sessionId: message.session_id, started: Promise.resolve(null), duplicate: true };
}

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

function appendQueued(session, entry) {
  const next = { ...session, queued: [...(session.queued ?? []), entry] };
  if (entry.context?.kind === "chat-resume") delete next.resumeTurn;
  return next;
}

function undoQueued(session, entry, original) {
  if (!session.queued?.some((item) => item.id === entry.id)) return session;
  const next = withoutQueued(session, entry.id);
  if (entry.context?.kind === "chat-resume" && !next.resumeTurn && original.resumeTurn) next.resumeTurn = original.resumeTurn;
  return next;
}

function removeQueuedEntry(state, sessionId, id) {
  const session = state.sessions[sessionId];
  const entry = session?.queued?.find((item) => item.id === id);
  if (!entry) return { state };
  const sessions = { ...state.sessions, [session.id]: withoutQueued(session, entry.id) };
  if (session.orchestrator?.taskId !== ASSISTANT_TASK_ID || !entry.clientMessageId) return { state: { ...state, sessions }, entry };
  const receipt = {
    id: state.next_id,
    session_id: session.id,
    role: "assistant",
    body: "The queued request was cancelled.",
    clientMessageId: entry.clientMessageId,
    context: { kind: "lookup-cancelled", queueId: entry.id },
  };
  return { state: { ...state, next_id: receipt.id + 1, sessions, messages: [...state.messages, receipt] }, entry, receipt };
}

function withNativeSessions(session, current, parked) {
  const { native_session_id: _current, native_sessions: _parked, ...rest } = session;
  return { ...rest, ...(current ? { native_session_id: current } : {}), ...(Object.keys(parked).length ? { native_sessions: parked } : {}) };
}

const turnOptions = ({ permissionMode, effort, ultracode, fastMode, replies }) => ({
  permissionMode,
  effort,
  ultracode,
  fastMode,
  replies,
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
    turn: { ...turnOptions(request), ...(request.notTyped ? { notTyped: true } : {}) },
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

async function previousSend(states, projectPath, clientMessageId, request = {}) {
  if (!clientMessageId && !Object.hasOwn(request, "resumeStoppedAt")) return null;
  if (clientMessageId) {
    const saved = await states.findMessage(projectPath, "clientMessageId", clientMessageId);
    if (saved) return saved;
  }
  return sentTwin(await states.get(projectPath), clientMessageId, request);
}

function sentTwin(state, clientMessageId, request) {
  if (Object.hasOwn(request, "resumeStoppedAt")) {
    const saved = state.sessions[request.sessionId]?.resumeTurn;
    if (!saved || saved.stoppedAt !== request.resumeStoppedAt) return { session_id: request.sessionId };
  }
  if (!clientMessageId) return null;
  const twin = state.messages.find((item) => item.clientMessageId === clientMessageId);
  if (twin) return twin;
  if (request.fromQueue !== undefined) return null;
  const queued = Object.values(state.sessions).find((item) => item.queued?.some((entry) => entry.clientMessageId === clientMessageId));
  return queued ? { session_id: queued.id } : null;
}

function sendRolledBack(session, staged, original, kept) {
  const next = { ...session };
  for (const field of SEND_ROLLBACK_FIELDS) {
    if (next[field] !== staged[field] || kept[field]) continue;
    if (Object.hasOwn(original, field)) next[field] = original[field];
    else delete next[field];
  }
  return next;
}

/**
 * Whether a new message sent while `provider` runs a turn waits in the queue instead of steering it: it asked to wait
 * and isn't in one of Angelo's own Chats, which always steer, or the turn can't take it.
 */
function waitsForTurn(request, session, provider, { compaction, compacting, guard }) {
  if (!provider || request.fromQueue !== undefined) return false;
  return (request.delivery === "queue" && !alwaysSteers(session)) || compaction || compacting || Boolean(guard) || !providerCapabilities(provider).steer;
}

module.exports = {
  cancelledLimitState,
  waitsForTurn,
  duplicateSend,
  withLimitFields,
  sessionForSend,
  withoutLimitResume,
  sentMessage,
  withoutQueued,
  appendQueued,
  undoQueued,
  removeQueuedEntry,
  withNativeSessions,
  turnOptions,
  queueEntry,
  previousSend,
  sentTwin,
  sendRolledBack,
};
