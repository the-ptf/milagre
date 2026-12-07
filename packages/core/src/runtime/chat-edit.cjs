const { randomUUID } = require("node:crypto");
const { chatKey, projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { backgroundBusyMessage, processWork } = require("@milagre/shared/chat-activity");
const { isLinkScopeKey } = require("@milagre/shared/chat-scopes");
const { canEditMessage, messagesAfter, messageEditText } = require("@milagre/shared/message-edit");
const { editOwner, failedEditMessage, rewindChat, rewindPlan, nativeTurn } = require("../agents/message-edit.cjs");
const { queuedImages } = require("../chat-images.cjs");

const STOP_TIMEOUT_MS = 30_000;
const LEFT_FILES_NOTE =
  "<milagre_note>The user edited an earlier message, so the turns after it were removed from this conversation. Files those turns changed were not all undone: re-read files before editing them.</milagre_note>";

/**
 * `chat:edit`: replace an earlier typed message and run the Chat again from it. A running turn stops first, the files the
 * removed turns changed go back when asked, the messages from the edited one on are replaced by an Edited divider, and the
 * provider's session rewinds to just before the message (Claude forks at the entry before its prompt, Codex reverts the
 * thread before its turn). Other providers, older messages and a refused rewind continue in a new session that is handed
 * the conversation up to the edit.
 */
function registerChatEdit({ commands, chats, agents, checkpoints, stopChat, sendAsUser, agentNotes, wait = waitFor }) {
  const states = chats.states;
  const pending = new Map();

  const editing = chats.editing;

  async function editAsUser(request, fallback = null) {
    const { projectPath, sessionId, messageId } = request ?? {};
    if (isLinkScopeKey(projectPath)) throw new Error("Messages in a Link Chat can't be edited yet. Send a new message instead.");
    if (!states.has(projectPath)) throw new Error("Open the project before editing its chats.");
    if (!Number.isSafeInteger(sessionId) || !Number.isSafeInteger(messageId)) throw new Error("Choose a message of an existing Chat to edit.");
    const chatId = chatKey(projectPath, sessionId);
    if (editing.has(chatId)) throw new Error("A message in this Chat is being edited. Try again after it finishes.");
    const owner = Symbol();
    editing.set(chatId, owner);
    try {
      return await replaceMessage(request, chatId, owner, fallback);
    } finally {
      editing.delete(chatId);
    }
  }

  async function replaceMessage(request, chatId, owner, fallback) {
    const { projectPath, sessionId, messageId } = request;
    if (fallback && (busy(chatId) || !failedEditMessage(await chatMessages(projectPath, sessionId), fallback))) return;
    const session = (await states.get(projectPath)).sessions[sessionId];
    if (!session) throw new Error("That chat is no longer in the project.");
    if (session.readOnlyReason) throw new Error(session.readOnlyReason);
    if (session.archived) throw new Error("Unarchive this Chat before editing its messages.");
    if (!canEditMessage((await chatMessages(projectPath, sessionId)).find((message) => message.id === messageId)))
      throw new Error("That message can't be edited. Only your own typed messages can.");
    const background = Math.max(agents.backgroundWork(chatId), processWork(session).length);
    if (background) throw new Error(backgroundBusyMessage("edit", background));
    if (busy(chatId)) {
      if (fallback) return;
      await stopChat(chatId);
      await wait(() => !busy(chatId), STOP_TIMEOUT_MS, "The running turn didn't stop. Try again once it has.");
    }
    const files = fallback ? null : await undoFiles(chatId, messageId, request.undoFiles);
    const current = (await states.get(projectPath)).sessions[sessionId];
    const messages = await chatMessages(projectPath, sessionId);
    const index = messages.findIndex((message) => message.id === messageId);
    if (index === -1) throw new Error("That message is no longer in the chat.");
    const original = messages[index];
    const plan = fallback || request.provider !== current.provider ? { fresh: true } : rewindPlan(current, messages, messageId);
    const context = fallback?.context ?? {
      kind: "message-edit",
      edited: messageId,
      removed: messagesAfter(messages, messageId),
      ...(files?.restored ? { restored: files.restored, kept: files.kept, recoveryId: files.recoveryId } : {}),
      ...(plan.fresh && index > 0 && current.provider === request.provider ? { newSession: true } : {}),
    };
    if (files?.left) agentNotes.set(chatId, [...(agentNotes.get(chatId) ?? []), LEFT_FILES_NOTE]);
    const attachments = request.keepAttachments ? await keptAttachments(original, request) : {};
    const rewound = await rewind(chatId, { messageId, fresh: Boolean(plan.fresh), replaces: fallback?.dividerId, fallback, context });
    if (!rewound) {
      await redoFiles(chatId, files);
      return;
    }
    const clientMessageId = request.clientMessageId || randomUUID();
    const {
      messageId: _id,
      undoFiles: _undo,
      keepAttachments: _keep,
      prAction: _pr,
      linearIssue: _linear,
      githubIssue: _github,
      compact: _c,
      ...send
    } = request;
    if (plan.fresh) pending.delete(chatId);
    else pending.set(chatId, { request, context, dividerId: rewound.dividerId, clientMessageId });
    try {
      return await sendAsUser({ ...send, delivery: undefined, ...attachments, rewind: plan, clientMessageId, [editOwner]: owner });
    } catch (error) {
      pending.delete(chatId);
      await rewound.undo().catch((failure) => console.warn("Milagre couldn't put back the messages of an edit that failed to send:", failure.message));
      await redoFiles(chatId, files);
      throw error;
    }
  }

  // The Chat without the edited message and everything after it, ending in the Edited divider the new message follows.
  async function rewind(chatId, edit) {
    const projectPath = projectOfKey(chatId);
    const sessionId = sessionIdFromKey(chatId);
    let before;
    let dropped = [];
    let note;
    const { state } = await states.update(
      projectPath,
      (latest) => {
        if (chats.runs[chatId] || chats.preparing.has(chatId) || chats.startingTurns.has(chatId))
          throw Object.assign(new Error("The chat is busy."), { chatBusy: true });
        if (
          edit.fallback &&
          !failedEditMessage(
            latest.messages.filter((item) => item.session_id === sessionId),
            edit.fallback,
          )
        )
          return latest;
        before = latest.sessions[sessionId];
        const rewound = rewindChat(latest, before, edit);
        dropped = rewound.dropped;
        note = { id: latest.next_id, session_id: sessionId, body: messageEditText(edit.context), role: "assistant", context: edit.context };
        return { ...rewound.state, next_id: note.id + 1, messages: [...rewound.state.messages, note] };
      },
      { chats: [sessionId] },
    );
    if (!note) return null;
    chats.broadcast(projectPath, state);
    const undo = async () => {
      const restored = await states.update(
        projectPath,
        (latest) => {
          const index = latest.messages.findIndex((message) => message.id === note.id && message.session_id === sessionId);
          if (index < 0 || !latest.sessions[sessionId]) return latest;
          const messages = [...latest.messages.slice(0, index), ...dropped, ...latest.messages.slice(index + 1)];
          const restoredSession = { ...latest.sessions[sessionId] };
          for (const key of ["native_sessions", "native_session_id", "suggestion", "suggestionTurnId"]) {
            if (!(key in restoredSession) && key in before) restoredSession[key] = before[key];
          }
          return { ...latest, sessions: { ...latest.sessions, [sessionId]: restoredSession }, messages };
        },
        { chats: [sessionId] },
      );
      chats.broadcast(projectPath, restored.state);
    };
    return { dividerId: note.id, undo };
  }

  async function chatMessages(projectPath, sessionId) {
    return (await states.chatMessages(projectPath, [sessionId])).filter((message) => message.session_id === sessionId);
  }

  function busy(chatId) {
    return chats.isBusy(chatId) || agents.isTurnActive(chatId) || checkpoints.capturing(chatId);
  }

  // An edit that never ran must not leave its undone files behind: redo them from the recovery checkpoint the undo saved.
  async function redoFiles(chatId, files) {
    if (!files?.recoveryId || !checkpoints.preview) return;
    try {
      const preview = await checkpoints.preview(chatId, files.recoveryId);
      const decisions = Object.fromEntries((preview?.files ?? []).map((file) => [file.key, file.conflict ? "keep" : "restore"]));
      await checkpoints.restore(chatId, { token: preview.token, decisions, approved: true });
    } catch (failure) {
      console.warn(`Milagre couldn't redo the files of an edit that failed to send (recovery ${files.recoveryId}):`, failure.message);
    }
  }

  async function undoFiles(chatId, messageId, choice) {
    const preview = await checkpoints.rewind(chatId, messageId);
    if (choice?.revision && choice.revision !== preview?.revision) throw new Error("Files changed. Review the updated file choices before sending.");
    if (choice?.decisions && preview?.files.some((file) => file.conflict && !choice.decisions[file.key]))
      throw new Error("Choose Keep current or Undo for each file changed since the turn.");
    if (!preview?.files.length) return null;
    if (!choice) return { left: true };
    const decisions = Object.fromEntries(preview.files.map((file) => [file.key, choice.decisions?.[file.key] ?? (file.conflict ? "keep" : "restore")]));
    const result = await checkpoints.restore(chatId, { token: preview.token, decisions, approved: true });
    return { restored: result.restored, kept: result.kept, recoveryId: result.recoveryId ?? undefined, left: result.kept > 0 };
  }

  // Each typed message keeps its place in the provider's session (Claude's prompt uuid, Codex's turn id) for a later edit.
  async function started(request, result) {
    const native = request.messageId != null && nativeTurn(request.provider, result);
    if (!native) return result;
    const projectPath = projectOfKey(request.chatId);
    await states
      .update(
        projectPath,
        (latest) => {
          const index = latest.messages.findIndex((message) => message.id === request.messageId);
          if (index === -1) return latest;
          const messages = latest.messages.slice();
          messages[index] = { ...messages[index], native };
          return { ...latest, messages };
        },
        { chats: [sessionIdFromKey(request.chatId)] },
      )
      .catch((error) => console.warn("Milagre couldn't keep a message's place in the agent's session:", error.message));
    return result;
  }

  // A provider that refused to rewind ran nothing: the edit runs again in a new session, replacing its divider and failed reply.
  function observe(chatId, event) {
    if (!["turn-completed", "turn-failed", "turn-cancelled"].includes(event.type)) return;
    const record = pending.get(chatId);
    pending.delete(chatId);
    if (!record || event.type !== "turn-failed" || !event.rewindFailed) return;
    return retry(chatId, record).catch((error) => console.warn("Milagre couldn't continue an edited message in a new session:", error.message));
  }

  async function retry(chatId, record) {
    const projectPath = projectOfKey(chatId);
    await wait(() => !busy(chatId) && !editing.has(chatId), STOP_TIMEOUT_MS, "The failed turn didn't end.");
    const messages = await chatMessages(projectPath, sessionIdFromKey(chatId));
    const message = failedEditMessage(messages, record);
    if (!message) return;
    const { images: _images, files: _files, clientMessageId: _client, ...request } = record.request;
    await editAsUser({ ...request, messageId: message.id, keepAttachments: true }, { ...record, context: { ...record.context, newSession: true } });
  }

  commands.handle("chat:edit", (_event, request) => editAsUser(request));
  return { editAsUser, observe, started };
}

// The edited message's own images and files stay, ahead of any the edit adds.
async function keptAttachments(original, request) {
  const files = [...new Set([...(original.files ?? []), ...(request.files ?? [])])];
  const prompt = request.prompt || request.body;
  return {
    images: [...(await queuedImages(original.images ?? [])), ...(request.images ?? [])],
    files,
    prompt:
      original.files?.length && !original.files.every((file) => prompt.includes(file)) ? `${prompt}\n\nAttached files:\n${original.files.join("\n")}` : prompt,
  };
}

async function waitFor(condition, timeoutMs, message) {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error(message);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

module.exports = { registerChatEdit };
