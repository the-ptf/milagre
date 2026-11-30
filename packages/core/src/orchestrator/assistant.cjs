const { ASSISTANT_TASK_ID } = require("@milagre/shared/orchestrator");
const { CALL_LANGUAGES } = require("@milagre/shared/orchestrator-voice");

const TURN_ENDS = new Set(["turn-completed", "turn-failed", "turn-cancelled"]);

/** The conversation shows plain text: a Markdown link keeps its words, and a bare address goes. */
function plainAnswer(text) {
  return text
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|www\.)[^)\s]*\)/g, "$1")
    .replace(/\(?(?:https?:\/\/|www\.)[^\s)]*[^\s).,;]\)?/g, "")
    .replace(/[ \t]+([.,;])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function assistantPrompt({ name, text, conversation, spoken }) {
  const lines = [
    `You are ${name}, the developer's Orchestrator in Milagre, answering a question they asked you in your conversation with them.`,
    "Look it up with your tools: the Connectors in milagre (their calendar, mail, Slack, Linear, docs and other services), the web, and files on this computer.",
    "Don't change code or start coding work: when the question needs that, say so in one sentence and they will ask you for a task.",
    "Answer in one to three short sentences of plain text in the language of their message: no markdown and no links (name a source in words when it matters).",
  ];
  if (spoken) {
    const language = CALL_LANGUAGES.find((entry) => entry.value === spoken)?.reply ?? "English";
    lines.push(
      `They are on a voice call and your answer is read aloud: answer in ${language}, start with the answer itself, no lists, markdown, ids or links, and nothing before the answer.`,
    );
  }
  if (conversation.length) lines.push("", "<conversation>", ...conversation.map((line) => line.replace(/\s+/g, " ").slice(0, 400)), "</conversation>");
  lines.push("", `<message>\n${String(text).slice(0, 6000)}\n</message>`);
  return lines.join("\n");
}

/**
 * The Orchestrator's own Chat: one hidden Chat in the No project home, on the assistant model, that answers what the
 * router can't from its task list (connected services, the web, files). Its answer goes back into the conversation as
 * the reply to the owner's message.
 */
function createAssistant({ store, settings, ports, now = Date.now }) {
  const waiting = [];
  const chatKeyOf = (chat) => ports.chatKey(chat.projectPath, chat.sessionId);
  const say = (message) => store.addMessage({ at: now(), ...message });
  const settle = (messageId) => {
    if (store.read().messages.some((message) => message.id === messageId && message.pending))
      store.updateMessage(messageId, () => ({ pending: false, replyDraft: null }));
  };
  let opening = null;

  async function open() {
    const saved = store.read().assistant;
    if (saved && (await ports.chatExists(saved))) return saved;
    opening ??= (async () => {
      const home = await ports.chatsHome();
      const worktreeId = await ports.projectWorktree(home);
      const sessionId = await ports.emptyChat(home, worktreeId, { title: settings().name, orchestrator: { taskId: ASSISTANT_TASK_ID, hidden: true } });
      const assistant = { projectPath: home, sessionId };
      store.update((current) => ({ ...current, assistant }));
      return assistant;
    })().finally(() => {
      opening = null;
    });
    return opening;
  }

  function finish(entry, text) {
    const index = waiting.indexOf(entry);
    if (index === -1) return;
    waiting.splice(index, 1);
    settle(entry.messageId);
    entry.rest?.(text);
    say({ role: "bot", text, answers: entry.messageId });
  }

  /** Sends the owner's message to the assistant Chat; its answer arrives through `observe`. */
  async function ask({ messageId, text, permissionMode, spoken = null, conversation = [], rest = null }) {
    const entry = { messageId, rest, chat: null };
    waiting.push(entry);
    try {
      const chat = await open();
      entry.chat = chatKeyOf(chat);
      const { provider, model } = settings().assistant;
      const worktreeId = await ports.projectWorktree(chat.projectPath);
      await ports.send({
        projectPath: chat.projectPath,
        sessionId: chat.sessionId,
        worktreeId: String(worktreeId),
        provider,
        model,
        permissionMode,
        body: text,
        prompt: assistantPrompt({ name: settings().name, text, conversation, spoken }),
        clientMessageId: messageId,
        delivery: "queue",
        images: [],
        files: [],
      });
    } catch (error) {
      finish(entry, `I couldn't look that up (${error?.message ?? error}).`);
    }
  }

  async function settleTurn(chatKey, event) {
    const entry = waiting.find((item) => item.chat === chatKey);
    if (!entry) return;
    const chat = store.read().assistant;
    const answer = chat ? await ports.replyAfter(chat, entry.messageId).catch(() => null) : null;
    if (answer === null) return;
    if (event.type === "turn-completed" && answer) return finish(entry, plainAnswer(answer));
    const reason = event.type === "turn-cancelled" ? "it was stopped" : (event.message ?? "it didn't answer");
    finish(entry, `I couldn't look that up: ${reason}. Open my Chat to see what happened.`);
  }

  /** In Ask mode the hidden Chat can stop on an approval or a question: the conversation says so, once per message. */
  function waitsForOwner(chatKey, event) {
    const entry = waiting.find((item) => item.chat === chatKey && !item.told);
    if (!entry) return;
    entry.told = true;
    const what = event.type === "question-request" ? "an answer from you" : `your OK${event.tool ? ` to use ${event.tool}` : ""}`;
    const text = `I need ${what} before I can answer. Open my Chat to reply.`;
    settle(entry.messageId);
    entry.rest?.(text);
    entry.rest = null;
    say({ role: "bot", text, answers: entry.messageId });
  }

  function observe(chatKey, event) {
    if (TURN_ENDS.has(event?.type)) void settleTurn(chatKey, event);
    else if (event?.type === "permission-request" || event?.type === "question-request") waitsForOwner(chatKey, event);
  }

  return { ask, observe, open };
}

module.exports = { createAssistant, assistantPrompt, plainAnswer };
