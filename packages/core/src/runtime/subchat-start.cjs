const { z } = require("zod");
const { PROVIDERS } = require("@milagre/shared/providers");
const { chatKey, projectOfKey, sessionIdFromKey } = require("@milagre/shared/agent-runs");
const { randomUUID } = require("node:crypto");
const { isLinkScopeKey, scopeFromKey } = require("@milagre/shared/chat-scopes");
const { resolveDirectModel } = require("@milagre/shared/direct-run");

const subchatInput = z.strictObject({
  body: z.string().trim().min(1).max(40_000),
  provider: z.enum(/** @type {[string, ...string[]]} */ ([...PROVIDERS])).optional(),
  model: z.string().min(1).max(200).optional(),
  sentFrom: z.enum(["phone", "tablet", "computer"]).optional(),
});

/**
 * `subchat:create [parentKey, { body, provider?, model?, sentFrom? }]`: the person starts a Subchat from the Agents pill.
 * It opens in the parent's Worktree, nests under the parent, and its first message is the person's own, not a Delegation.
 */
function registerSubchatStart({ commands, agents, chats, scopeStates, existingChat, sendAsUser, linkRuntime }) {
  async function agentFor(parentKey, parent, input) {
    const settings = chats.turnSettings(parentKey) ?? {};
    const provider = input.provider ?? settings.provider ?? parent.provider ?? "claude";
    const permissionMode = settings.permissionMode ?? agents.permissionMode(parentKey);
    if (!input.model && provider === settings.provider && settings.model)
      return { provider, model: settings.model, ...(settings.effort ? { effort: settings.effort } : {}), permissionMode };
    const models = await commands.get("agent:models")({}, projectOfKey(parentKey));
    const picked = resolveDirectModel({ provider, ...(input.model ? { model: input.model } : {}) }, models);
    return { provider, model: picked.model, ...(picked.effort ? { effort: picked.effort } : {}), permissionMode };
  }

  commands.handle("subchat:create", async (_event, parentKey, request) => {
    await existingChat("starting a Subchat")(parentKey);
    const input = subchatInput.parse(request);
    const projectPath = projectOfKey(parentKey);
    const parent = (await scopeStates.get(projectPath)).sessions[sessionIdFromKey(parentKey)];
    if (!parent) throw new Error("That Chat is no longer in its Project.");
    if (parent.readOnlyReason) throw new Error(parent.readOnlyReason);
    const agent = await agentFor(parentKey, parent, input);
    if (isLinkScopeKey(projectPath)) {
      const { linkId } = scopeFromKey(projectPath);
      const sessionId = await linkRuntime().startSubchat(linkId, parent.id);
      const send = { linkId, sessionId, operationId: randomUUID(), body: input.body, prompt: input.body, images: [], files: [], ...agent };
      await commands.get("link:send")({}, { ...send, ...(input.sentFrom ? { sentFrom: input.sentFrom } : {}) });
      return { chatKey: chatKey(projectPath, sessionId) };
    }
    const sessionId = await chats.emptyChat(projectPath, parent.worktree_id);
    const key = chatKey(projectPath, sessionId);
    await chats.adoptSubchat(key, parentKey);
    await sendAsUser({
      projectPath,
      sessionId,
      worktreeId: parent.worktree_id,
      body: input.body,
      prompt: input.body,
      images: [],
      files: [],
      ...agent,
      ...(input.sentFrom ? { sentFrom: input.sentFrom } : {}),
    });
    return { chatKey: key };
  });
}

module.exports = { registerSubchatStart };
