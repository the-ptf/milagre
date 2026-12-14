import { ASSISTANT_TASK_ID } from "./orchestrator.mjs";
import { retryKind, TASK_CHAT_CHANGED } from "./send-retry.mjs";
import { ipcErrorMessage } from "./result.mjs";

export const canCancelOutbox = (item) => item.status !== "sending" && item.phase !== "dispatching";
export function queuedChat(computerId, owner, chat, id, sessionId = chat?.id) {
  const taskId = chat?.orchestrator?.taskId;
  return {
    computerId,
    owner,
    conversation: sessionId == null ? id : `chat:${sessionId}`,
    ...(taskId && taskId !== ASSISTANT_TASK_ID && chat.id === sessionId ? { taskId } : {}),
  };
}

export function taskRecoveryTarget(item, computerId, owner, chat) {
  if (!item.taskId || item.taskId !== chat?.orchestrator?.taskId || chat.archived || chat.readOnlyReason) return;
  if (item.computerId !== computerId || item.owner !== owner || item.link || item.request.sessionId == null || item.request.sessionId === chat.id) return;
  if (item.status !== "failed" || item.phase !== "ready" || item.createWorktree) return;
  return { sessionId: chat.id, worktreeId: chat.worktree_id };
}

const lane = (item) => JSON.stringify([item.computerId, item.owner, item.conversation]);
const failedRedirect = (item) => item.redirected === true && item.status === "failed" && item.phase === "ready";
const RECEIPT_ONLY = -1;
function storeForVersionOne(item) {
  const taskReply = item.taskId && item.request.sessionId != null && (item.phase === "ready" || item.phase === "dispatching");
  if (!taskReply && !failedRedirect(item)) return item;
  const uncertain = item.phase === "dispatching";
  return {
    ...item,
    ...(uncertain ? { sessionId: item.request.sessionId, request: { ...item.request, sessionId: RECEIPT_ONLY } } : {}),
    conversation: failedRedirect(item) ? `failed:${item.id}` : item.conversation,
    status: "failed",
    phase: uncertain ? "dispatching" : "creating",
    redirectQueued: item.status === "queued" || item.status === "sending",
    redirectError: item.error,
    error: uncertain ? "Update Milagre to check delivery of this reply." : "Update Milagre to retry this reply, or cancel it here.",
  };
}
function restoreDeliveryQueue(item) {
  if ((!item.taskId && !item.redirected) || item.request.sessionId == null || item.status === "sent") return item;
  if (item.taskId && item.request.sessionId === RECEIPT_ONLY && item.phase === "dispatching" && item.sessionId > 0) {
    const { sessionId, ...reply } = item;
    item = { ...reply, request: { ...reply.request, sessionId } };
  }
  if (item.taskId) item = { ...item, request: { ...item.request, expectedTaskId: item.taskId } };
  if (item.redirected && item.conversation === `failed:${item.id}`) item = { ...item, conversation: `chat:${item.request.sessionId}` };
  if (typeof item.redirectError !== "string") return item;
  const { redirectQueued, redirectError, ...reply } = item;
  return { ...reply, status: redirectQueued ? "queued" : "failed", phase: item.phase === "dispatching" ? "dispatching" : "ready", error: redirectError };
}
const validItem = (item) =>
  item &&
  [item.id, item.computerId, item.owner, item.conversation].every((value) => typeof value === "string" && value.length) &&
  ["queued", "sending", "sent", "failed"].includes(item.status) &&
  ["ready", "creating", "dispatching", "done"].includes(item.phase) &&
  typeof item.request?.body === "string" &&
  Array.isArray(item.request.images) &&
  Array.isArray(item.request.files) &&
  Array.isArray(item.attachments) &&
  item.attachments.every((file) => file && typeof file.name === "string" && (typeof file.base64 === "string" || typeof file.path === "string"));

/** A live send whose attachments are already on the computer, as the outbox item that would deliver it. */
export function unsentOutboxItem({ computerId, computerName, request, link, chat }) {
  return {
    id: request.clientMessageId,
    ...queuedChat(computerId, request.projectPath, link ? null : chat, request.clientMessageId, request.sessionId ?? null),
    computerName: computerName || "Computer",
    request,
    ...(link ? { link } : {}),
    attachments: [],
  };
}

/** One durable outbox per device. Writes commit before the composer clears or any remote mutation starts. */
export function createOutbox({ storage, deliver, available, isTaskChat, now = Date.now }) {
  let snapshot = { loaded: false, items: [], error: "" };
  let revision = 0;
  let serial = Promise.resolve();
  const listeners = new Set();
  const running = new Set();
  const publish = (next) => {
    snapshot = next;
    for (const fn of listeners) fn();
  };
  const ordered = (fn) => {
    const result = serial.then(fn);
    serial = result.catch(() => {});
    return result;
  };
  async function save(items) {
    try {
      await storage.write({ version: 1, revision: revision + 1, items: items.map(storeForVersionOne) }, revision);
      revision++;
      publish({ loaded: true, items, error: "" });
    } catch (error) {
      publish({ ...snapshot, error: `Could not save queued messages: ${ipcErrorMessage(error)}. Keep this app open and retry.` });
      throw error;
    }
  }
  const ready = ordered(async () => {
    try {
      const saved = await storage.read();
      if (
        saved &&
        (saved.version !== 1 ||
          !Array.isArray(saved.items) ||
          !Number.isSafeInteger(saved.revision) ||
          saved.revision < 0 ||
          !saved.items.every(validItem) ||
          new Set(saved.items.map((item) => item.id)).size !== saved.items.length)
      )
        throw new Error("The saved queue cannot be read");
      revision = saved?.revision ?? 0;
      const items = (saved?.items ?? []).map((item) =>
        item.status !== "sending"
          ? item
          : {
              ...item,
              status: item.phase === "creating" ? "failed" : "queued",
              error:
                item.phase === "creating" ? "Worktree creation may have finished. Check that computer, then recover this message to the correct Chat." : "",
            },
      );
      publish({ loaded: true, items: items.map(restoreDeliveryQueue), error: "" });
    } catch (error) {
      publish({ ...snapshot, error: `Could not read queued messages: ${ipcErrorMessage(error)}. The saved queue has been kept.` });
      throw error;
    }
  });
  void ready.catch(() => {});
  async function requireTaskChat(item, sessionId) {
    if (item.taskId && (await isTaskChat?.(item, sessionId, item.taskId)) !== true)
      throw new Error("Angelo hasn't confirmed this as the task's current Chat. Your reply is still saved.");
  }
  async function update(id, patch) {
    return ordered(async () => {
      const item = snapshot.items.find((entry) => entry.id === id);
      if (!item) throw new Error("Message is no longer queued.");
      const next = { ...item, ...patch };
      await save(snapshot.items.map((entry) => (entry.id === id ? next : entry)));
      return next;
    });
  }
  function requeue(item, moveToEnd) {
    const queued = { ...item, status: "queued", error: "" };
    return save(
      moveToEnd ? [...snapshot.items.filter((entry) => entry.id !== item.id), queued] : snapshot.items.map((entry) => (entry.id === item.id ? queued : entry)),
    );
  }
  async function run(item) {
    const key = lane(item);
    if (running.has(key)) return;
    running.add(key);
    try {
      const claimed = await ordered(async () => {
        const current = snapshot.items.find((entry) => entry.id === item.id);
        if (!current || current.status !== "queued" || snapshot.error) return null;
        const next = { ...current, status: "sending", error: "" };
        await save(snapshot.items.map((entry) => (entry.id === item.id ? next : entry)));
        return next;
      });
      if (!claimed) return;
      item = claimed;
      const checkTask = () => requireTaskChat(item, item.request.sessionId);
      const receipt = await deliver(
        item,
        async (patch) => {
          if (patch.phase === "dispatching") await checkTask();
          return update(item.id, patch);
        },
        checkTask,
      );
      await ordered(() =>
        save(
          snapshot.items.map((entry) => {
            if (entry.id === item.id)
              return {
                ...entry,
                status: "sent",
                phase: "done",
                sentAt: now(),
                sessionId: receipt.sessionId,
                attachments: [],
                request: { ...entry.request, images: [], files: [] },
              };
            if (lane(entry) === key && entry.request.sessionId == null)
              return {
                ...entry,
                request: { ...entry.request, sessionId: receipt.sessionId, worktreeId: receipt.worktreeId ?? entry.request.worktreeId },
                createWorktree: undefined,
              };
            return entry;
          }),
        ),
      );
    } catch (error) {
      const current = snapshot.items.find((entry) => entry.id === item.id);
      if (current && !snapshot.error) {
        const retry = retryKind(error);
        const rejectedTarget = item.taskId && ipcErrorMessage(error).endsWith(TASK_CHAT_CHANGED);
        const phase = (retry === "unsent" || rejectedTarget) && item.phase !== "dispatching" ? "ready" : current.phase;
        const unknownSetup = phase === "creating";
        await update(item.id, {
          status: retry && !unknownSetup ? "queued" : "failed",
          phase,
          error: unknownSetup
            ? "Worktree creation may have finished. Check that computer, then recover this message to the correct Chat."
            : retry
              ? phase === "dispatching"
                ? "Waiting to confirm delivery. Milagre will check the computer before retrying this message."
                : "Waiting for the computer to reconnect. Your message is saved on this device."
              : ipcErrorMessage(error),
        }).catch(() => {});
      }
    } finally {
      running.delete(key);
    }
  }
  const api = {
    ready,
    getSnapshot: () => snapshot,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async enqueue(input) {
      await ready;
      return ordered(async () => {
        if (snapshot.error) throw new Error(snapshot.error);
        if (snapshot.items.some((item) => item.id === input.id)) throw new Error("Message is already queued.");
        const item = JSON.parse(JSON.stringify({ ...input, status: "queued", phase: "ready", createdAt: now(), error: "" }));
        if (item.taskId) item.request.expectedTaskId = item.taskId;
        await save([...snapshot.items, item]);
        return item;
      });
    },
    async queueUnsent(failure, input) {
      if (!input || retryKind(failure) !== "unsent") return false;
      try {
        await api.enqueue(input);
      } catch {
        return false;
      }
      void api.flush().catch(() => {});
      return true;
    },
    async remove(id) {
      await ready;
      return ordered(async () => {
        if (snapshot.error) throw new Error(snapshot.error);
        const item = snapshot.items.find((entry) => entry.id === id);
        if (item && !canCancelOutbox(item)) throw new Error("Delivery may already have started. Check delivery before removing this message.");
        await save(snapshot.items.filter((entry) => entry.id !== id));
      });
    },
    async retry(id) {
      await ready;
      await ordered(async () => {
        if (snapshot.error) throw new Error(snapshot.error);
        const item = snapshot.items.find((entry) => entry.id === id);
        if (!item || item.status === "sending" || item.status === "sent") return;
        if (item.phase === "creating") throw new Error(item.error);
        await requeue(item, failedRedirect(item));
      });
      await api.flush();
    },
    async recover(id, target) {
      await ready;
      if (snapshot.error) throw new Error(snapshot.error);
      const item = snapshot.items.find((entry) => entry.id === id);
      if (!item || item.status !== "failed" || !canCancelOutbox(item)) throw new Error("Check delivery before recovering this message.");
      await requireTaskChat(item, target.sessionId);
      await ordered(async () => {
        if (snapshot.error) throw new Error(snapshot.error);
        if (!snapshot.items.includes(item)) throw new Error("This message changed while checking the destination. Check the queue again.");
        const recovered = {
          ...item,
          redirected: item.redirected || (item.request.sessionId != null && item.request.sessionId !== target.sessionId),
          phase: "ready",
          createWorktree: undefined,
          conversation: `chat:${target.sessionId}`,
          request: { ...item.request, ...target, ...(item.taskId ? { expectedTaskId: item.taskId } : {}) },
        };
        await requeue(recovered, lane(item) !== lane(recovered) || failedRedirect(item));
      });
      await api.flush();
    },
    async retryStorage() {
      await ready;
      if (running.size) throw new Error("Wait for the current delivery to finish, then retry saving.");
      return ordered(() =>
        save(
          snapshot.items.map((item) =>
            item.status !== "sending"
              ? item
              : {
                  ...item,
                  status: item.phase === "creating" ? "failed" : "queued",
                  error:
                    item.phase === "creating" ? "Worktree creation may have finished. Check that computer, then recover this message to the correct Chat." : "",
                },
          ),
        ),
      );
    },
    async flush() {
      await ready;
      if (snapshot.error) return;
      const first = new Map();
      for (const item of snapshot.items) {
        if (item.status === "sent" || failedRedirect(item)) continue;
        const key = lane(item);
        if (!first.has(key)) first.set(key, item);
      }
      await Promise.all([...first.values()].filter((item) => item.status === "queued" && available(item)).map(run));
    },
  };
  return api;
}
