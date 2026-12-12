const path = require("node:path");
const { chatMentionsContext } = require("../chat-mentions.cjs");
const { computerMentionsContext } = require("../computer-mentions.cjs");
const { createChatDocuments, chatDocumentToolDefinitions } = require("../chat-documents.cjs");

const note = ({ kind, document }) =>
  `Document ${kind === "detached" ? "detached" : kind === "attached" ? "attached" : "updated"}: ${document.title || document.url}`;

function registerTurnContext({ commands, dataDir, connectors, existingChat, chats, scopeStates, computerScope, emit = () => {} }) {
  const documents = createChatDocuments({
    file: path.join(dataDir, "chat-documents.json"),
    connectors,
    validateChat: existingChat("attaching a Document"),
    onChange: (key, change) => {
      const { kind, document } = change;
      emit("chat-documents:changed", { key, change: kind, url: document.url });
      if (key.startsWith("milagre-link:")) return;
      void chats.addNote(key, { body: note(change), context: { kind: "documents", change: kind, url: document.url, title: document.title } }).catch(() => {});
    },
  });
  for (const [method, name] of [
    ["list", "list"],
    ["attach", "attach"],
    ["detach", "detach"],
    ["setNote", "set-note"],
  ])
    commands.handle(`chat-documents:${method === "setNote" ? name : method}`, (_context, request) => documents[method](request));
  return {
    documents: {
      ...documents,
      tools: (chatId, context) =>
        chatDocumentToolDefinitions(
          chatId,
          documents,
          (id) => !!context?.provider && !!context.accountId && connectors.allows(id, context.provider, context.accountId),
        ),
    },
    async build(request, { accountId, active }) {
      const [mentions, computers, listed] = await Promise.all([
        chatMentionsContext(request, (key) => scopeStates().get(key)).catch(() => ""),
        computerMentionsContext(request, computerScope()).catch(() => ""),
        active ? null : documents.forTurn(request.chatId, { allows: (id) => connectors.allows(id, request.provider, accountId) }).catch(() => null),
      ]);
      return { text: [mentions, listed?.text, computers].filter(Boolean).join("\n\n"), commit: () => listed?.commit() };
    },
  };
}

module.exports = { registerTurnContext };
