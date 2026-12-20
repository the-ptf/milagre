const { projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { createCheckpoints } = require("./checkpoints.cjs");
const { checkpointRestoreText } = require("@milagre/shared/checkpoint-restore");
const { providerCapabilities } = require("@milagre/shared/provider-capabilities");

function agentRestoreNote(context) {
  const files = `${context.restored} ${context.restored === 1 ? "file" : "files"}`;
  const what = context.redo
    ? `redid this Chat's changes to ${files} with Redo (putting back what Undo changes had undone)`
    : `undid this Chat's changes to ${files} with Undo changes`;
  return `<milagre_note>The user ${what}. Re-read files before editing.</milagre_note>`;
}

function registerCheckpoints(commands, { directory, states, busy, ready, note = async () => {}, tell = () => {}, assertWritable = async () => {} }) {
  const preparing = new Set();
  const lanes = new Map();
  function inLane(chatId, work) {
    const run = (lanes.get(chatId) ?? Promise.resolve()).then(work);
    const settled = run.catch(() => {});
    lanes.set(chatId, settled);
    void settled.then(() => lanes.get(chatId) === settled && lanes.delete(chatId));
    return run;
  }
  function begin(request) {
    preparing.add(request.chatId);
    return inLane(request.chatId, async () => {
      await ready();
      await assertWritable(request.chatId);
      return store.begin({
        chatId: request.chatId,
        roots: await rootsFor(request.chatId),
        permissionMode: request.permissionMode,
        messageId: request.messageId,
        prompt: request.body,
      });
    }).finally(() => preparing.delete(request.chatId));
  }
  async function rootsFor(chatId) {
    const scope = projectOfKey(chatId),
      id = sessionIdFromKey(chatId);
    if (typeof chatId !== "string" || !scope || !Number.isSafeInteger(id) || !states.has(scope)) throw new Error("Open an existing Chat to use checkpoints");
    const context = await states.executionContext(scope, id, { readOnly: true });
    if (!context.cwd) throw new Error("The Chat has no Worktree");
    return context.workspaceRoots ?? [context.cwd];
  }
  const store = createCheckpoints({
    directory,
    assertWritable,
    validateRoots: async (chatId, roots) => {
      const current = await rootsFor(chatId);
      if (JSON.stringify(current.toSorted()) !== JSON.stringify(roots.toSorted())) throw new Error("The checkpoint belongs to a different Worktree");
    },
    assertIdle: async (roots) => {
      for (const scope of states.projects()) {
        const state = await states.get(scope);
        for (const session of Object.values(state.sessions)) {
          if (!busy(`${scope}#${session.id}`) && !preparing.has(`${scope}#${session.id}`)) continue;
          const worktrees = session.worktrees?.map((member) => member.worktreePath) ?? [state.worktrees[session.worktree_id]?.path];
          if (worktrees.some((root) => roots.includes(root))) throw new Error("A Chat is still running in this folder. Undo files once it finishes.");
        }
      }
    },
  });
  for (const method of ["list", "preview", "restore"])
    commands.handle(`checkpoint:${method}`, async (_context, request = {}) => {
      await ready();
      await rootsFor(request.chatId);
      if (method === "list") return store.list(request.chatId);
      if (method === "preview") return store.preview(request.chatId, request.id);
      await assertWritable(request.chatId);
      const result = await store.restore(request.chatId, request);
      if (result.restored > 0 && result.recoveryId) {
        const context = {
          kind: "checkpoint-restore",
          checkpointId: result.checkpointId,
          recoveryId: result.recoveryId,
          restored: result.restored,
          kept: result.kept,
          redo: result.redo,
        };
        await note(request.chatId, { body: checkpointRestoreText(context), context }).catch((error) => console.warn("Checkpoint note failed:", error.message));
        tell(request.chatId, agentRestoreNote(context));
      }
      return result;
    });
  const rewind = async (chatId, messageId) => {
    await ready();
    if (!Number.isSafeInteger(messageId)) throw new Error("Choose a message of this Chat");
    return store.rewind(chatId, messageId, await rootsFor(chatId));
  };
  commands.handle("checkpoint:rewind", (_context, request = {}) => rewind(request.chatId, request.messageId));
  return {
    rewind,
    preview: async (chatId, id) => {
      await ready();
      return store.preview(chatId, id);
    },
    restore: async (chatId, request) => {
      await assertWritable(chatId);
      return store.restore(chatId, request);
    },
    capturing: (chatId) => preparing.has(chatId) || store.running(chatId),
    beforeTask: async (request) => {
      const toolGate = begin(request).catch((error) => console.warn("Checkpoint start capture failed:", error.message));
      if (!providerCapabilities(request.provider).holdsToolCalls) await toolGate;
      return { toolGate };
    },
    finish: (chatId) => inLane(chatId, () => store.finish(chatId)),
    discard: (chatId, messageId) => inLane(chatId, () => store.discard(chatId, messageId)),
  };
}
module.exports = { agentRestoreNote, registerCheckpoints };
