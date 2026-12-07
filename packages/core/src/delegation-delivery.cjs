const { lastUserModel, projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { resolveDirectModel } = require("@milagre/shared/direct-run");
const { callerMode, modeRank } = require("./agents/permissions.cjs");

/** How a Delegation reaches its Chat on this computer: the turn it starts there, and the permission mode it runs in. */
function createDelegationDelivery({ chats, agents, project, messages, models = async () => ({}) }) {
  function turnOptions(key, state, requester, mode) {
    const latest = chats.turnSettings(key);
    if (latest) return latest;
    const session = state.sessions[sessionIdFromKey(key)];
    const lastUsed = state.messages.findLast((message) => message.role === "user" && message.model && state.sessions[message.session_id]?.provider);
    const fallback = chats.turnSettings(requester) ?? {};
    return {
      provider: session?.provider ?? (lastUsed ? state.sessions[lastUsed.session_id].provider : (fallback.provider ?? "claude")),
      model: lastUserModel(state, session.id) || lastUsed?.model || fallback.model,
      permissionMode: session?.permissionMode ?? callerMode(mode ?? agents.permissionMode(requester)),
      tldrEnabled: fallback.tldrEnabled,
      replies: fallback.replies,
    };
  }

  async function deliveryMode(key, requester) {
    const saved = (await project(projectOfKey(key)).catch(() => null))?.sessions?.[sessionIdFromKey(key)]?.permissionMode;
    const modes = [agents.permissionMode(key, null), chats.turnSettings(key)?.permissionMode, saved].filter(Boolean);
    return modes.length ? modes.reduce((most, mode) => (modeRank(mode) > modeRank(most) ? mode : most)) : callerMode(agents.permissionMode(requester));
  }

  async function deliver(key, { body, prompt, context, mode, agent }) {
    const projectPath = projectOfKey(key);
    let state = await project(projectPath);
    const session = state.sessions[sessionIdFromKey(key)];
    if (!session) throw new Error("that Chat is no longer in its Project");
    if (!chats.turnSettings(key)) state = { ...state, messages: await messages(projectPath) };
    const { started, queued } = await chats.send({
      body,
      prompt,
      context,
      images: [],
      files: [],
      ...turnOptions(key, state, context.from, mode),
      ...agent,
      projectPath,
      sessionId: session.id,
      worktreeId: session.worktree_id,
    });
    return { started, queued: Boolean(queued) };
  }

  /** The provider, model and effort a new Chat starts on, checked against this computer's models for the Project. */
  async function agentModel(projectPath, request) {
    const { provider, model, effort } = resolveDirectModel(request, await models(projectPath));
    return { provider, model, ...(effort ? { effort } : {}) };
  }

  return { agentModel, deliver, deliveryMode };
}

module.exports = { createDelegationDelivery };
