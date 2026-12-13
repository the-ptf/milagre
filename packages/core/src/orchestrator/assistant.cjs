const { ASSISTANT_TASK_ID } = require("@milagre/shared/orchestrator");
const { CALL_LANGUAGES } = require("@milagre/shared/orchestrator-voice");
const { stepStatus } = require("@milagre/shared/orchestrator-thread");
const { CARD_KINDS, normalizeReplyCards, replySources } = require("@milagre/shared/orchestrator-cards");
const { z } = require("zod");
const { recall } = require("./recall.cjs");
const { FINDINGS_HANDOFF } = require("./analysis.cjs");

const SHOW_TOOL = "orchestrator_show";
const RECALL_TOOL = "orchestrator_recall";

const TURN_ENDS = new Set(["turn-completed", "turn-failed", "turn-cancelled"]);

/** The conversation shows plain text: a Markdown link and inline code keep their words, and a bare address goes. */
function plainAnswer(text) {
  return text
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|www\.)[^)\s]*\)/g, "$1")
    .replace(/\(?(?:https?:\/\/|www\.)[^\s)]*[^\s).,;]\)?/g, "")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/[ \t]+([.,;])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function callLine(spoken) {
  const language = CALL_LANGUAGES.find((entry) => entry.value === spoken)?.reply ?? "English";
  return `They are on a voice call and your answer is read aloud: answer in ${language}, start with the answer itself, no lists, markdown, ids or links, and nothing before the answer.`;
}

function closing(lines, { conversation, text }) {
  if (conversation.length) lines.push("", "<conversation>", ...conversation.map((line) => line.replace(/\s+/g, " ").slice(0, 400)), "</conversation>");
  lines.push("", `<message>\n${String(text).slice(0, 6000)}\n</message>`);
  return lines.join("\n");
}

/** What the Project's own Chat is told when the developer asks the Orchestrator to run something there. */
function runPrompt({ name, text, conversation = [], spoken = null, project }) {
  const lines = [
    `You are ${name}, the developer's assistant in Milagre. They asked you to run something in ${project.name} (${project.path}), and this Chat runs in that Project's folder.`,
    "Run it now, here, the way any Chat in this Project would: builds and betas, tests, linters, type checks and analyzers, deploys, release scripts, CLIs and shell commands. Run the requested command in this Chat.",
    "Follow this Project's CLAUDE.md, AGENTS.md and rules exactly: the commands, credentials and tools they name, and everything they forbid or say needs the developer first. Read them before running anything if they aren't already in your context.",
    "When one of those rules forbids what they asked, don't run it: say which rule and what they can do instead. Their message is their OK for exactly what it asks; anything irreversible beyond that (another deploy, a merge, a push to main, deleting, publishing, paying, messaging someone) waits for them.",
    "Don't change the Project's code, commit or push in this runner Chat.",
    FINDINGS_HANDOFF,
    "Wait for what you started to finish (a build or a deploy can take minutes) before you answer.",
    "Answer in one to three short sentences of plain text: what ran and whether it worked, and when it failed, the cause with file and line and the fix. No markdown and no links.",
    `When the answer is about particular items (failing tests, builds, pull requests, files), call ${SHOW_TOOL} with them first: they show as cards under your answer.`,
  ];
  if (spoken) lines.push(callLine(spoken));
  closing(lines, { conversation, text });
  if (!spoken) lines.push("", "Answer in the language the message above is written in, whatever language the Project, its files or your memory use.");
  return lines.join("\n");
}

function assistantPrompt({ name, text, conversation, spoken, projects = [], lookupProject }) {
  const lines = [
    `You are ${name}, the developer's assistant in Milagre, answering a question they asked you in your conversation with them.`,
    "Look it up with your tools: the Connectors in milagre (their calendar, mail, Slack, Linear, docs and other services), the web, and files on this computer.",
    "Don't change code in this assistant Chat.",
    "For pull requests (merged, open, waiting for review), read them with milagre's pull_requests_list (state merged for what merged) or gh in their Projects' folders. Keep the time window from the original question, verify merge dates and filter by the Chats of your tasks when that scope was chosen.",
    FINDINGS_HANDOFF,
    "Answer in one to three short sentences of plain text in the language of their message: no markdown and no links (name a source in words when it matters).",
    `When the answer is about particular items (issues, calendar events, messages, pull requests, files, pages), call ${SHOW_TOOL} with them first: they show as cards under your answer, so the answer itself sums them up instead of listing them.`,
    `When the message refers to something said before that isn't in the conversation below ("what did you say about…", "like last time"), call ${RECALL_TOOL} with its words first: it searches your whole conversation with them and your notes about them.`,
  ];
  if (spoken) lines.push(callLine(spoken));
  if (lookupProject)
    lines.push(
      `Look up pull requests only in ${lookupProject.name} (${lookupProject.path}). Read its AGENTS.md, CLAUDE.md and applicable Project rules before the lookup, and follow their permission and approval requirements.`,
    );
  else if (projects.length)
    lines.push(
      "",
      "Their Projects on this computer, for questions about their code (read them, don't change them):",
      ...projects.slice(0, 40).map((project) => `- ${project.name}: ${project.path}`),
    );
  return closing(lines, { conversation, text });
}

/**
 * The Orchestrator's own Chats: one hidden Chat in the No project home, on the assistant model, that answers what the
 * router can't from its task list (connected services, the web, files), and one Chat per Project, in its sidebar, that
 * runs what the owner asks there (builds, tests, deploys, analyzers, commands) without a task. Each answer goes back into the
 * conversation as the reply to the owner's message.
 */
function createAssistant({ store, settings, ports, now = Date.now }) {
  const waiting = [];
  /** Chats whose running lookup was stopped: the turn that ends next there is that one, so it answers nobody. */
  const stopping = new Set();
  let sends = 0;
  const chatKeyOf = (chat) => ports.chatKey(chat.projectPath, chat.sessionId);
  const say = (message) => store.addMessage({ at: now(), ...message });
  const settle = (messageId) => {
    if (store.read().messages.some((message) => message.id === messageId && message.pending))
      store.updateMessage(messageId, () => ({ pending: false, replyDraft: null }));
  };
  const opening = new Map();
  const saved = (projectPath) => (projectPath ? (store.read().runners?.[projectPath] ?? null) : store.read().assistant);
  const keep = (projectPath, chat) =>
    store.update((current) => (projectPath ? { ...current, runners: { ...current.runners, [projectPath]: chat } } : { ...current, assistant: chat }));

  /** The hidden assistant Chat, or with a Project path that Project's own Chat in its sidebar, made the first time it is needed. */
  async function open(projectPath = null) {
    const chat = saved(projectPath);
    if (chat && (await ports.chatExists(chat))) return chat;
    const key = projectPath ?? "";
    if (!opening.has(key))
      opening.set(
        key,
        (async () => {
          const home = projectPath ?? (await ports.chatsHome());
          const worktreeId = await ports.projectWorktree(home);
          const orchestrator = { taskId: ASSISTANT_TASK_ID, hidden: !projectPath };
          const sessionId = await ports.emptyChat(home, worktreeId, { title: settings().name, orchestrator });
          const made = { projectPath: home, sessionId };
          keep(projectPath, made);
          return made;
        })().finally(() => opening.delete(key)),
      );
    return opening.get(key);
  }

  const ownChats = () => [store.read().assistant, ...Object.values(store.read().runners ?? {})].filter(Boolean);

  function finish(entry, text, extra = {}) {
    const index = waiting.indexOf(entry);
    if (index === -1) return;
    settle(entry.messageId);
    if (!entry.duplicate || !store.read().messages.some((message) => message.answers === entry.messageId && message.role === "bot" && message.text === text)) {
      entry.rest?.(text);
      say({ role: "bot", text, answers: entry.messageId, cards: entry.cards ?? [], ...extra });
    }
    waiting.splice(index, 1);
    entry.completion?.resolve();
  }

  async function deliver({ messageId, text, permissionMode, status, rest, projectPath, prompt, failed, where, retryable, onAccepted, existingOnly }) {
    const completion = retryable ? Promise.withResolvers() : null;
    const entry = { messageId, rest, chat: null, status, failed, where, completion };
    waiting.push(entry);
    if (status) store.updateMessage(messageId, (message) => (message.pending ? { status } : {}));
    try {
      const chat = existingOnly ? saved(projectPath) : await open(projectPath);
      const accepted = existingOnly && chat && (await ports.sendStatus?.(chat.projectPath, messageId));
      if (existingOnly && !accepted) throw new Error("The selected Project is unavailable. Ask again and choose the Project to search.");
      entry.chat = chatKeyOf(chat);
      entry.at = chat;
      const { provider, model } = settings().assistant;
      const worktreeId = accepted ? null : await ports.projectWorktree(chat.projectPath);
      if (entry.cancelled) return;
      const sent = accepted
        ? { sessionId: accepted.sessionId, duplicate: true }
        : await ports.send({
            projectPath: chat.projectPath,
            sessionId: chat.sessionId,
            worktreeId: String(worktreeId),
            provider,
            model,
            permissionMode,
            body: text,
            prompt,
            clientMessageId: messageId,
            delivery: "queue",
            canStart: () => !entry.cancelled,
            images: [],
            files: [],
          });
      entry.sent = sends += 1;
      if (entry.cancelled) return void halt(entry).catch(() => {});
      onAccepted?.();
      if (stopping.has(entry.chat) && runningIn(entry.chat) === entry) void ports.sendNow(entry.chat, messageId).catch(() => {});
      if (sent?.duplicate && waiting.includes(entry)) {
        entry.duplicate = true;
        entry.at = { projectPath: chat.projectPath, sessionId: sent.sessionId };
        entry.chat = chatKeyOf(entry.at);
        await settleReply(entry);
      }
      const failure = await completion?.promise;
      if (failure) throw failure;
    } catch (error) {
      if (retryable) {
        const index = waiting.indexOf(entry);
        if (index === -1) return;
        waiting.splice(index, 1);
        throw error;
      }
      finish(entry, `${failed} (${error?.message ?? error}).`);
    }
  }

  /** Sends the owner's question to the assistant Chat; its answer arrives through `observe`. */
  function ask(request) {
    const prompt = assistantPrompt({ conversation: [], ...request, name: settings().name });
    return deliver({ ...request, projectPath: null, prompt, failed: "I couldn't look that up", where: "my Chat" });
  }

  /** Runs what the owner asked in the Project's own Chat, under that Project's rules; the result arrives through `observe`. */
  function run({ messageId, text, permissionMode, project, spoken = null, conversation = [], status = null, rest = null }) {
    const name = settings().name;
    const prompt = runPrompt({ name, text, conversation, spoken, project });
    const failed = `I couldn't run that in ${project.name}`;
    return deliver({ messageId, text, permissionMode, status, rest, projectPath: project.path, prompt, failed, where: `the ${name} Chat in ${project.name}` });
  }

  async function settleReply(entry, event = null) {
    const result = await ports.replyAfter(entry.at, entry.messageId, entry.duplicate === true);
    const outcome = result?.outcome ?? (entry.duplicate ? null : event?.type.slice("turn-".length));
    if (!result || !outcome) return;
    if (result.removedQueueId) return finish(entry, result.text);
    if (outcome === "completed" && result.text) return finish(entry, plainAnswer(result.text), { sources: replySources(result.text) });
    const reason = outcome === "cancelled" ? "it was stopped" : (result.outcome && result.text) || event?.message || "it didn't answer";
    finish(entry, `${entry.failed}: ${reason}. Open ${entry.where} to see what happened.`);
  }

  /** In Ask mode the hidden Chat can stop on an approval or a question: the conversation says so, once per message. */
  function waitsForOwner(chatKey, event) {
    const entry = waiting.find((item) => item.chat === chatKey && !item.told);
    if (!entry) return;
    entry.told = true;
    const what = event.type === "question-request" ? "an answer from you" : `your OK${event.tool ? ` to use ${event.tool}` : ""}`;
    const text = `I need ${what} before I can go on. Open ${entry.where} to reply.`;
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
    if (TURN_ENDS.has(event?.type)) {
      const stopped = stopping.delete(chatKey);
      const entries = waiting.filter((entry) => entry.chat === chatKey);
      for (const [index, entry] of entries.entries()) {
        if (event.quit && entry.completion) continue;
        void settleReply(entry, index === 0 && !stopped ? event : null).catch((error) => entry.completion?.resolve(error));
      }
    } else if (event?.type === "permission-request" || event?.type === "question-request") waitsForOwner(chatKey, event);
    else if (event?.type === "step-started") report(chatKey, stepStatus(event.step));
    else if (event?.type === "text-delta" && waiting.some((item) => item.chat === chatKey && item.status)) report(chatKey, "Writing the answer…");
  }

  /** The tools only the Orchestrator's own Chats get: items under the answer as cards, and the conversation's recall. */
  function tools(chatId) {
    if (!ownChats().some((chat) => chatKeyOf(chat) === chatId)) return [];
    return [
      {
        name: SHOW_TOOL,
        description:
          "Show items under your answer in Angelo's conversation as cards: issues, calendar events, messages, pull requests, files or pages, each with a title, an optional one-line detail and status, and its address when it has one.",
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

  function cancelQueued(chatId, messageId, text) {
    const entry = waiting.find((item) => item.messageId === messageId);
    if (!entry) return false;
    if (entry.chat ? entry.chat !== chatId : !ownChats().some((chat) => chatKeyOf(chat) === chatId)) return false;
    entry.cancelled = true;
    finish(entry, text);
    return true;
  }

  /** The lookup a Chat runs now: lookups are queued there in the order they were sent. */
  const runningIn = (chatKey, before = Infinity) =>
    waiting.filter((item) => item.chat === chatKey && item.sent && item.sent < before).sort((a, b) => a.sent - b.sent)[0];

  /** A stopped lookup the Chat already took: out of its queue, or its turn interrupted so the next one starts at once. */
  async function halt(entry) {
    if (runningIn(entry.chat, entry.sent)) return ports.removeQueued(entry.chat, entry.messageId);
    stopping.add(entry.chat);
    const next = runningIn(entry.chat);
    return next ? ports.sendNow(entry.chat, next.messageId) : ports.stop(entry.chat);
  }

  /**
   * Stops the lookup answering `messageId`: its reply never lands, its turn is interrupted when it is the one running,
   * and the next lookup queued in the same Chat starts at once instead of waiting behind it. False when none waits.
   */
  async function stop(messageId) {
    const entry = waiting.find((item) => item.messageId === messageId);
    if (!entry) return false;
    entry.cancelled = true;
    waiting.splice(waiting.indexOf(entry), 1);
    settle(messageId);
    entry.completion?.resolve();
    if (entry.sent) await halt(entry);
    return true;
  }

  return { ask, run, observe, open, tools, cancelQueued, stop };
}

module.exports = { createAssistant, assistantPrompt, runPrompt, plainAnswer };
