const { ASSISTANT_TASK_ID } = require("@milagre/shared/orchestrator");
const { CALL_LANGUAGES } = require("@milagre/shared/orchestrator-voice");
const { stepStatus } = require("@milagre/shared/orchestrator-thread");
const { CARD_KINDS, normalizeReplyCards, replySources } = require("@milagre/shared/orchestrator-cards");
const { z } = require("zod");
const { recall } = require("./recall.cjs");

const SHOW_TOOL = "orchestrator_show";
const RECALL_TOOL = "orchestrator_recall";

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

function assistantPrompt({ name, text, conversation, spoken, projects = [] }) {
  const lines = [
    `You are ${name}, the developer's Orchestrator in Milagre, answering a question they asked you in your conversation with them.`,
    "Look it up with your tools: the Connectors in milagre (their calendar, mail, Slack, Linear, docs and other services), the web, and files on this computer.",
    "Don't change code or start coding work: when the question needs that, say so in one sentence and they will ask you for a task.",
    "Answer in one to three short sentences of plain text in the language of their message: no markdown and no links (name a source in words when it matters).",
    `When the answer is about particular items (issues, calendar events, messages, pull requests, files, pages), call ${SHOW_TOOL} with them first: they show as cards under your answer, so the answer itself sums them up instead of listing them.`,
    `When the message refers to something said before that isn't in the conversation below ("what did you say about…", "like last time"), call ${RECALL_TOOL} with its words first: it searches your whole conversation with them and your notes about them.`,
  ];
  if (spoken) {
    const language = CALL_LANGUAGES.find((entry) => entry.value === spoken)?.reply ?? "English";
    lines.push(
      `They are on a voice call and your answer is read aloud: answer in ${language}, start with the answer itself, no lists, markdown, ids or links, and nothing before the answer.`,
    );
  }
  if (projects.length)
    lines.push(
      "",
      "Their Projects on this computer, for questions about their code (read them, don't change them):",
      ...projects.slice(0, 40).map((project) => `- ${project.name}: ${project.path}`),
    );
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

  function finish(entry, text, extra = {}) {
    const index = waiting.indexOf(entry);
    if (index === -1) return;
    waiting.splice(index, 1);
    settle(entry.messageId);
    entry.rest?.(text);
    say({ role: "bot", text, answers: entry.messageId, cards: entry.cards ?? [], ...extra });
  }

  /** Sends the owner's message to the assistant Chat; its answer arrives through `observe`. */
  async function ask({ messageId, text, permissionMode, spoken = null, conversation = [], projects = [], status = null, rest = null }) {
    const entry = { messageId, rest, chat: null, status };
    waiting.push(entry);
    if (status) store.updateMessage(messageId, (message) => (message.pending ? { status } : {}));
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
        prompt: assistantPrompt({ name: settings().name, text, conversation, spoken, projects }),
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
    if (event.type === "turn-completed" && answer) return finish(entry, plainAnswer(answer), { sources: replySources(answer) });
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

  /** What the waiting message's working line says: the Chat's latest step, then that it is writing the answer. */
  function report(chatKey, status) {
    const entry = waiting.find((item) => item.chat === chatKey);
    if (!entry || !status || entry.status === status) return;
    entry.status = status;
    store.updateMessage(entry.messageId, (message) => (message.pending ? { status } : {}));
  }

  function observe(chatKey, event) {
    if (TURN_ENDS.has(event?.type)) void settleTurn(chatKey, event);
    else if (event?.type === "permission-request" || event?.type === "question-request") waitsForOwner(chatKey, event);
    else if (event?.type === "step-started") report(chatKey, stepStatus(event.step));
    else if (event?.type === "text-delta" && waiting.some((item) => item.chat === chatKey && item.status)) report(chatKey, "Writing the answer…");
  }

  /** The tool only the assistant Chat gets: items it puts under its answer as cards. */
  function tools(chatId) {
    const chat = store.read().assistant;
    if (!chat || chatKeyOf(chat) !== chatId) return [];
    return [
      {
        name: SHOW_TOOL,
        description:
          "Show items under your answer in the Orchestrator's conversation as cards: issues, calendar events, messages, pull requests, files or pages, each with a title, an optional one-line detail and status, and its address when it has one.",
        input: {
          items: z
            .array(
              z.object({
                kind: z.enum(CARD_KINDS),
                title: z.string().min(1).max(140),
                detail: z.string().max(200).optional(),
                status: z.string().max(40).optional(),
                url: z.string().max(2000).optional(),
              }),
            )
            .min(1)
            .max(12),
        },
        readOnly: true,
        run: async ({ items }) => {
          const entry = waiting.find((item) => item.chat === chatId);
          if (!entry) return "Nothing is waiting for an answer right now, so there is nowhere to show them.";
          entry.cards = normalizeReplyCards([...(entry.cards ?? []), ...items]);
          return "They show under your answer. Keep the answer short and don't list them again.";
        },
      },
      {
        name: RECALL_TOOL,
        description:
          "Search your whole conversation with the developer (older than what your prompt shows) and your notes about them for words, newest best match first, each line dated.",
        input: { query: z.string().min(1).max(256) },
        readOnly: true,
        run: async ({ query }) => {
          const { messages, memory } = store.read();
          const found = recall({ messages, notes: memory.notes }, query);
          return found.length ? found.join("\n") : "Nothing in the conversation or your notes matches that.";
        },
      },
    ];
  }

  return { ask, observe, open, tools };
}

module.exports = { createAssistant, assistantPrompt, plainAnswer };
