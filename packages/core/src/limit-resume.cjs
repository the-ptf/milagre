const { randomUUID } = require("node:crypto");
const { queuedImages } = require("./chat-images.cjs");
const { accountSwitchText, limitResetText } = require("@milagre/shared/usage-limit");
const { chatKey, projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");

const { withLimitFields } = require("./agents/chat-session-state.cjs");

const DAY_MS = 24 * 60 * 60 * 1000;
const RESET_ALLOWANCE_MS = 60 * 1000;
const CHECK_MS = 30 * 1000;
const LIMIT_PROMPT =
  "Your last turn stopped because the account hit its plan's usage limit, and Milagre switched this chat to another account. Continue where you left off; if the last request has no answer yet, answer it now. Check what is already done before repeating any of it.";

const RESET_PROMPT =
  "Your last turn stopped because the account hit its plan's usage limit. The limit has reset. Continue where you left off; check what is already done before repeating any of it.";

function eligibleLimitTurn(state, session, stopped) {
  if (!session || !stopped || session.archived || session.provider !== stopped.provider || session.queued?.length) return false;
  const messages = state.messages.filter((message) => message.session_id === session.id);
  const source = messages.find((message) => message.id === stopped.sourceMessageId);
  return (
    source?.context?.kind === "limit" &&
    source.context.provider === stopped.provider &&
    !messages.some((message) => message.id > source.id && message.role === "user")
  );
}

function scheduledResume(stopped, mode, assignmentId, at) {
  return { ...stopped, assignmentId, mode, sendId: randomUUID(), expiresAt: at + RESET_ALLOWANCE_MS + DAY_MS };
}

function limitResumeInput(state, session) {
  const { id: sessionId, limitResume: pending } = session;
  return session.native_session_id
    ? null
    : state.messages.findLast(
        (message) =>
          message.session_id === sessionId &&
          message.role === "user" &&
          (pending.inputMessageId == null
            ? message.id < pending.sourceMessageId && message.context?.kind !== "limit-reset"
            : message.id === pending.inputMessageId),
      );
}

function limitResumeFlight(session, token, policy) {
  const { id, limitResume, limitTurn } = session;
  let deferred = false;
  return {
    sendId: limitResume.sendId,
    stage(messageId, dividerId) {
      if (!policy.stage) return {};
      policy.stage(limitResume.sendId);
      return { limitResume: { ...limitResume, staged: { messageId, dividerId } } };
    },
    canStart() {
      if (!token.valid()) return false;
      if (!policy.allowed()) deferred = true;
      return !deferred;
    },
    claimStart() {
      if (deferred) return false;
      if (policy.claim(limitResume.sendId)) return true;
      deferred = policy.unclaimed(limitResume.sendId);
      return false;
    },
    deferred: () => deferred,
    restore(state, source) {
      const current = state.sessions[id];
      if (
        !deferred ||
        !token.valid() ||
        source.clientMessageId !== limitResume.sendId ||
        !current ||
        current.archived ||
        (current.limitResume && current.limitResume.staged?.messageId !== source.id)
      )
        return state;
      return withLimitFields(state, id, { limitResume, limitTurn });
    },
  };
}

function assertLimitResume(host, request, session, state) {
  const pending = session?.limitResume;
  if (
    !pending ||
    pending.sendId !== request.limitResumeId ||
    host.now() > pending.expiresAt ||
    (state &&
      (!host.limitTurnIdle(request.projectPath, session.id) || !eligibleLimitTurn(state, session, pending) || (request.canStart && !request.canStart())))
  )
    throw Object.assign(new Error("This continuation was cancelled or superseded."), { limitResumeStale: true });
}

async function settleStage(host, projectPath, id, sendId, recover) {
  const { state, changed } = await host.states.update(
    projectPath,
    (latest) => {
      const pending = latest.sessions[id]?.limitResume;
      if (pending?.sendId !== sendId || !pending.staged) return latest;
      const { staged, ...limitResume } = pending;
      const source = latest.messages.find((m) => m.id === staged.messageId && m.session_id === id);
      if (
        !recover ||
        source?.context?.kind !== "limit-reset" ||
        source.clientMessageId !== sendId ||
        latest.messages.some((m) => m.session_id === id && m.role === "user" && m.id > source.id)
      )
        return withLimitFields(latest, id, { limitResume: undefined });
      const { mode: _mode, sendId: _sendId, expiresAt: _expiresAt, ...limitTurn } = limitResume;
      const messages = latest.messages.filter((m) => m.session_id !== id || (m.id !== source.id && m.id !== staged.dividerId));
      return withLimitFields({ ...latest, messages }, id, { limitResume, limitTurn });
    },
    { chats: [id] },
  );
  if (changed) {
    await host.states.flush(projectPath);
    const current = await host.states.get(projectPath);
    host.broadcast(projectPath, current);
    return current;
  }
  return state;
}

function continuationPolicy(host, chatId, session, turn) {
  return host.resumePolicy?.(chatId, session, turn) ?? { allowed: () => !turn.guard?.runner };
}

function accountSwitchRequest(host, chatId, session, turn, provider, label, token) {
  const policy = continuationPolicy(host, chatId, session, turn);
  const canStart = () => (!token || token.valid()) && policy.allowed();
  if (!canStart()) return null;
  const context = { kind: "account-switch", provider, label };
  return {
    ...turn,
    projectPath: projectOfKey(chatId),
    sessionId: session.id,
    body: accountSwitchText(context),
    ...(policy.permissionMode ? { permissionMode: policy.permissionMode } : {}),
    ...(token || policy.permissionMode ? { canStart, limitSwitchToken: true } : {}),
    context,
    prompt: session.native_session_id ? LIMIT_PROMPT : turn.prompt,
    images: [],
    files: [],
  };
}

async function sendLimitResume(host, projectPath, state, session, policy, flight) {
  const { id: sessionId, limitResume: pending } = session;
  const input = limitResumeInput(state, session);
  if (!session.native_session_id && !input) throw new Error("Cannot continue after the usage limit: the original message is unavailable.");
  const images = await queuedImages(input?.images);
  if (images.length !== (input?.images?.length ?? 0))
    throw new Error("Cannot continue after the usage limit: an original image is unavailable. Restore it or send the request again.");
  return host.send({
    ...pending.turn,
    projectPath,
    sessionId,
    body: limitResetText(),
    context: { kind: "limit-reset" },
    permissionMode: policy.permissionMode ?? session.permissionMode ?? pending.turn.permissionMode,
    prompt: session.native_session_id ? RESET_PROMPT : (pending.turn.prompt ?? RESET_PROMPT),
    images,
    files: input?.files ?? [],
    clientMessageId: pending.sendId,
    limitResumeId: pending.sendId,
    expectedAccountId: pending.accountId,
    canStart: flight.canStart,
    claimStart: policy.claim && flight.claimStart,
  });
}

async function runLimitResume(host, projectPath, sessionId, { accountId, token = host.limitResumeToken(projectPath, sessionId), sendId }) {
  const key = chatKey(projectPath, sessionId);
  let state = await host.states.load(projectPath, [sessionId]);
  if (host.limitResumeFlights.has(key) || !token.valid()) return false;
  const current = state.sessions[sessionId];
  if (!current?.limitResume || current.limitResume.sendId !== sendId) return false;
  const policy = continuationPolicy(host, key, current, current.limitResume.turn);
  if (current.limitResume.staged) state = await settleStage(host, projectPath, sessionId, sendId, policy.unclaimed?.(sendId) === true);
  const session = state.sessions[sessionId];
  const pending = session?.limitResume;
  if (!pending || pending.sendId !== sendId || !token.valid()) return false;
  if (!eligibleLimitTurn(state, session, pending)) {
    await host.cancelLimitResume(projectPath, sessionId, sendId);
    return false;
  }
  if (!host.limitTurnIdle(projectPath, sessionId)) return false;
  if (
    pending.accountId !== accountId ||
    host.now() > pending.expiresAt ||
    !Number.isFinite(Date.parse(pending.at)) ||
    (pending.mode === "automatic" && Date.parse(pending.at) - pending.stoppedAt > DAY_MS)
  ) {
    await host.cancelLimitResume(projectPath, sessionId);
    return false;
  }
  if (host.now() < Date.parse(pending.at) + RESET_ALLOWANCE_MS) return false;
  const flight = limitResumeFlight(session, token, policy);
  if (host.limitResumeFlights.has(key) || !flight.canStart()) return false;
  host.limitResumeFlights.set(key, flight);
  try {
    const sent = await sendLimitResume(host, projectPath, state, session, policy, flight);
    void sent.started
      .then(() => policy.stage && settleStage(host, projectPath, sessionId, sendId, false))
      .catch((error) => console.warn("Could not finish a staged limit reset", error))
      .finally(() => {
        if (host.limitResumeFlights.get(key) === flight) host.limitResumeFlights.delete(key);
      });
    return !sent.duplicate;
  } catch (error) {
    if (host.limitResumeFlights.get(key) === flight) host.limitResumeFlights.delete(key);
    if (flight.deferred()) return false;
    if (error.limitResumeStale) await host.cancelLimitResume(projectPath, sessionId, sendId);
    if (error.limitResumeStale || !token.valid()) return false;
    throw error;
  }
}

function createLimitResume({
  chats,
  settings,
  scopes,
  readState,
  prepareScope,
  cleanup,
  accountId,
  assignmentId,
  now = Date.now,
  timers = globalThis,
  onError = console.warn,
}) {
  let stopped = false;
  let timer = null;
  let ticking = null;
  let discovered = false;
  const pendingScopes = new Map();
  const unread = new Set();

  function trackState(projectPath, state) {
    const pending = Object.values(state?.sessions ?? {}).filter((session) => session.limitResume);
    if (pending.length) pendingScopes.set(projectPath, pending);
    else pendingScopes.delete(projectPath);
  }
  const fence = (token) => ({ ...token, valid: () => !stopped && token.valid() });

  async function observe(chatId, event, token) {
    if (stopped || event.type !== "turn-failed" || !event.limit || !settings.resumeAtReset()) return false;
    const at = Date.parse(event.limit.resetsAt);
    if (!Number.isFinite(at) || at <= now() || at - now() > DAY_MS) return false;
    const projectPath = projectOfKey(chatId);
    const sessionId = sessionIdFromKey(chatId);
    const selected = await accountId(projectPath, event.limit.provider);
    if (stopped || !token.valid() || !settings.resumeAtReset()) return false;
    return chats.scheduleLimitResume(projectPath, sessionId, {
      mode: "automatic",
      accountId: selected,
      assignmentId: assignmentId?.(projectPath, event.limit.provider),
      token: fence(token),
    });
  }

  async function schedule(projectPath, sessionId, sourceMessageId) {
    const token = chats.limitResumeToken(projectPath, sessionId);
    const session = (await readState(projectPath))?.sessions[sessionId];
    if (!session?.limitTurn) throw new Error("This Chat no longer has a usage-limited turn to continue.");
    const selected = await accountId(projectPath, session.limitTurn.provider);
    if (stopped || !token.valid()) return false;
    token.sourceMessageId = sourceMessageId;
    return chats.scheduleLimitResume(projectPath, sessionId, {
      mode: "manual",
      accountId: selected,
      assignmentId: assignmentId?.(projectPath, session.limitTurn.provider),
      token: fence(token),
    });
  }

  async function sweep() {
    cleanup?.retry();
    if (!discovered) {
      for (const projectPath of await scopes()) unread.add(projectPath);
      discovered = true;
    }
    for (const projectPath of unread) {
      if (stopped) return;
      try {
        trackState(projectPath, await readState(projectPath));
        unread.delete(projectPath);
      } catch (error) {
        onError(`Milagre couldn't read usage-limit continuations in ${projectPath}:`, error.message);
      }
    }
    for (const [projectPath, sessions] of pendingScopes) {
      if (stopped) return;
      try {
        for (const session of sessions) {
          const pending = session.limitResume;
          if (!pending || now() < Date.parse(pending.at) + RESET_ALLOWANCE_MS) continue;
          if (stopped) return;
          const token = chats.limitResumeToken(projectPath, session.id);
          if ((await prepareScope(projectPath, session.id, pending)) === false) continue;
          if (stopped || !token.valid()) continue;
          if (now() > pending.expiresAt || pending.assignmentId !== assignmentId?.(projectPath, pending.provider)) {
            await chats.cancelLimitResume(projectPath, session.id, pending.sendId);
            continue;
          }
          const selected = await accountId(projectPath, pending.provider);
          if (stopped || !token.valid()) continue;
          await chats.runLimitResume(projectPath, session.id, { accountId: selected, token: fence(token), sendId: pending.sendId });
        }
      } catch (error) {
        onError(`Milagre couldn't continue a usage-limited Chat in ${projectPath}:`, error.message);
      }
    }
  }

  function tick() {
    if (stopped) return Promise.resolve();
    ticking ??= sweep()
      .catch((error) => onError("Milagre couldn't check usage-limit continuations:", error.message))
      .finally(() => {
        ticking = null;
      });
    return ticking;
  }

  return {
    observe,
    trackState,
    schedule,
    tick,
    start() {
      if (timer !== null || stopped) return;
      timer = timers.setInterval(() => void tick(), CHECK_MS);
      timer.unref?.();
      void tick();
    },
    async stop() {
      stopped = true;
      if (timer !== null) timers.clearInterval(timer);
      await Promise.all([ticking, cleanup?.drain()]);
    },
  };
}

module.exports = {
  scheduledResume,
  accountSwitchRequest,
  runLimitResume,
  assertLimitResume,
  createLimitResume,
  eligibleLimitTurn,
  DAY_MS,
  RESET_ALLOWANCE_MS,
  RESET_PROMPT,
};
