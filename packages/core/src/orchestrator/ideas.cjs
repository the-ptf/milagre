const { randomUUID } = require("node:crypto");
const { canRetractSuggestion } = require("@milagre/shared/orchestrator");
const { normalizeReplySources } = require("@milagre/shared/orchestrator-cards");
const { IDEA_NOTICE, ideaReply, ideaShowAt, ideaTomorrow, sameIdea, startOfDay } = require("@milagre/shared/orchestrator-ideas");

const { LEARNED_SOURCE } = require("./memory-learn.cjs");

const DAY_MS = 24 * 60 * 60 * 1000;
const LIVE = new Set(["open", "later"]);

const neverNote = (title) => `Don't suggest ideas like "${title}".`;

/**
 * Angelo's ideas: proposals it posts as its own messages, each with Do it and Not now. Nothing here changes code or
 * starts work until the owner says Do it; `startTask` makes that a task like one they typed.
 */
function createIdeas({ store, settings, now, startTask, notify }) {
  const ideaMessage = (messageId) => store.read().messages.find((message) => message.id === messageId && message.kind === "idea" && message.idea) ?? null;
  const setIdea = (messageId, patch) => store.updateMessage(messageId, (message) => ({ idea: { ...message.idea, ...patch } }));

  function postedSince(at) {
    return store.read().messages.filter((message) => message.kind === "idea" && message.at >= at).length;
  }

  function known(title) {
    const { messages, ideas } = store.read();
    return (
      messages.some((message) => message.kind === "idea" && message.idea && sameIdea(message.idea.title, title)) ||
      ideas.held.some((entry) => sameIdea(entry.title, title))
    );
  }

  function whenToShow(at) {
    const config = settings();
    const quiet = ideaShowAt(config.ideasQuiet, at);
    if (postedSince(startOfDay(at)) < config.ideasPerDay) return quiet;
    return Math.max(quiet, ideaShowAt(config.ideasQuiet, startOfDay(at + DAY_MS)));
  }

  function post(entry) {
    const config = settings();
    const { id, title, brief, source, projectPath, fromTaskId, text, sources } = entry;
    const idea = { id, title, brief, source, projectPath, fromTaskId, status: "open", taskId: null, askAt: null };
    const message = store.addMessage({ role: "bot", kind: "idea", at: now(), text, sources, idea });
    if (message && config.ideasNotify) notify({ requestId: `${IDEA_NOTICE}${id}`, title: `${config.name} has an idea`, body: text });
    return message;
  }

  function hold(entry, showAt) {
    store.update((current) => ({ ...current, ideas: { held: [...current.ideas.held, { ...entry, showAt }] } }));
  }

  /** Posts the idea, or holds it for the end of quiet hours or for tomorrow once today's are used up. */
  function propose({ text, title, brief, sources = [] }, { source, projectPath = null, fromTaskId = null }) {
    if (!settings().enabled) return { status: "disabled" };
    if (known(title)) return { status: "duplicate" };
    const entry = { id: randomUUID(), title, brief, text, sources: normalizeReplySources(sources), source, projectPath, fromTaskId };
    const at = now();
    const showAt = whenToShow(at);
    if (showAt > at) {
      hold(entry, showAt);
      return { status: "held", showAt };
    }
    return { status: "posted", messageId: post(entry)?.id ?? null };
  }

  /** Posts held ideas whose time came and asks again the ones the owner put off until today. */
  function tick() {
    const at = now();
    const { ideas, messages } = store.read();
    const free = whenToShow(at) <= at;
    const due = ideas.held.filter((entry) => free || entry.showAt <= at);
    if (due.length) {
      const posting = new Set(due.map((entry) => entry.id));
      store.update((current) => ({ ...current, ideas: { held: current.ideas.held.filter((entry) => !posting.has(entry.id)) } }));
      for (const entry of due) {
        const showAt = whenToShow(at);
        if (showAt > at) hold(entry, showAt);
        else post(entry);
      }
    }
    for (const message of messages.filter((entry) => entry.kind === "idea" && entry.idea?.status === "later" && entry.idea.askAt <= at)) {
      if (whenToShow(at) > at) continue;
      store.update((current) => ({ ...current, messages: current.messages.filter((entry) => entry.id !== message.id) }));
      post({ ...message.idea, text: message.text, sources: message.sources ?? [] });
    }
  }

  function accept(message, said = "Do it", extra = "", sentAs = null) {
    const taskId = startTask(message, { said, extra, sentAs });
    setIdea(message.id, { status: "accepted", taskId, askAt: null });
    return taskId;
  }

  function never(message) {
    const at = now();
    const note = {
      id: randomUUID(),
      text: neverNote(message.idea.title),
      group: "work",
      source: LEARNED_SOURCE,
      project: message.idea.projectPath,
      enabled: true,
      createdAt: at,
    };
    store.update((current) => ({ ...current, memory: { ...current.memory, notes: [...current.memory.notes, note], updatedAt: at } }));
    setIdea(message.id, { status: "never", askAt: null });
  }

  function reopen(message) {
    const { idea } = message;
    if (idea.status === "accepted") {
      const task = idea.taskId ? store.task(idea.taskId) : null;
      if (task && !canRetractSuggestion(task)) throw new Error("That task has already started. Open it in Angelo.");
      store.update((current) => ({
        ...current,
        tasks: current.tasks.filter((entry) => entry.id !== idea.taskId),
        messages: current.messages.filter((entry) => !idea.taskId || entry.taskId !== idea.taskId),
      }));
    }
    if (idea.status === "never") {
      const text = neverNote(idea.title);
      store.update((current) => ({
        ...current,
        memory: { ...current.memory, notes: current.memory.notes.filter((note) => !(note.source === LEARNED_SOURCE && note.text === text)), updatedAt: now() },
      }));
    }
    setIdea(message.id, { status: "open", taskId: null, askAt: null });
  }

  /** Do it, Not now, Ask me tomorrow, Don't suggest like this, or Undo on the idea in `messageId`. */
  function resolve(messageId, action) {
    const message = ideaMessage(String(messageId));
    if (!message) throw new Error("This idea is no longer available.");
    const { status } = message.idea;
    if (action === "undo") {
      if (status !== "open") reopen(message);
    } else if (!LIVE.has(status)) return message.idea;
    else if (action === "accept") accept(message);
    else if (action === "dismiss") setIdea(message.id, { status: "dismissed", askAt: null });
    else if (action === "later") setIdea(message.id, { status: "later", askAt: ideaTomorrow(settings().ideasQuiet, now()) });
    else if (action === "never") never(message);
    else throw new Error("Unknown idea action.");
    return ideaMessage(message.id)?.idea ?? null;
  }

  /**
   * A typed yes or no to an idea: to the one it quotes, or to the newest message when that is an open idea. Returns
   * `{ taskId }` (null after a no), or null when it decided nothing and the message goes to Angelo as usual.
   */
  function reply(words, replyTo, sentAs = null) {
    const { messages } = store.read();
    const target = replyTo ? ideaMessage(replyTo) : messages.at(-1)?.kind === "idea" ? messages.at(-1) : null;
    if (!target?.idea || !LIVE.has(target.idea.status)) return null;
    const decided = ideaReply(words);
    if (!decided) return null;
    if (decided.action === "accept") return { taskId: accept(target, words, decided.rest, sentAs) };
    store.addMessage({ role: "user", text: words, replyTo: { id: target.id, text: target.idea.title }, ...(sentAs && { sentAs }) });
    setIdea(target.id, { status: "dismissed", askAt: null });
    return { taskId: null };
  }

  return { propose, resolve, reply, tick };
}

module.exports = { createIdeas, neverNote };
