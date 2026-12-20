const { randomUUID } = require("node:crypto");
const { canRetractSuggestion } = require("@milagre/shared/orchestrator");
const {
  IDEAS_WAITING_MAX,
  IDEA_SPOKEN,
  ideaReply,
  ideaShowAt,
  ideaTomorrow,
  inQuietHours,
  sameIdea,
  startOfDay,
  takesIdeas,
} = require("@milagre/shared/orchestrator-ideas");

const { LEARNED_SOURCE } = require("./memory-learn.cjs");

const LIVE = new Set(["open", "later"]);
const TITLES_MAX = 40;

const neverNote = (title) => `Don't suggest ideas like "${title}".`;

/** The state with the idea in `messageId` changed, and no longer waiting to be asked again. */
function withIdea(state, messageId, patch) {
  const id = state.messages.find((message) => message.id === messageId)?.idea?.id;
  return {
    ...state,
    messages: state.messages.map((message) => (message.id === messageId ? { ...message, idea: { ...message.idea, ...patch } } : message)),
    ideas: { ...state.ideas, held: state.ideas.held.filter((entry) => entry.id !== id) },
  };
}

function ideaPost(entry, at) {
  const { id, title, brief, detail, after, source, projectPath, fromTaskId, text } = entry;
  const idea = { id, title, brief, detail, after, source, projectPath, fromTaskId, status: "open", taskId: null, askAt: null };
  return { id: randomUUID(), at, role: "bot", kind: "idea", text, taskId: null, images: 0, pending: false, brief: null, idea };
}

/** Whether Angelo asked the owner something they haven't answered since: a choice, a question, or what a task waits on. */
function askedSomething(messages, taskOf) {
  const since = messages.slice(messages.findLastIndex((message) => message.role === "user" && !message.routine) + 1);
  return since.some(
    (message) =>
      message.role === "bot" &&
      message.kind !== "idea" &&
      (message.choices?.length > 0 ||
        message.text?.trimEnd().endsWith("?") ||
        (message.taskId && ["needs-answer", "needs-project"].includes(taskOf(message.taskId)?.state))),
  );
}

/**
 * Angelo's ideas: proposals it posts as its own messages, each with Do it and Not now. Nothing here changes code or
 * starts work until the owner says Do it; `startTask` makes that a task like one they typed.
 */
function createIdeas({ store, settings, now, startTask, notify }) {
  const ideaMessage = (messageId) => store.read().messages.find((message) => message.id === messageId && message.kind === "idea" && message.idea) ?? null;
  const setIdea = (messageId, patch) => store.update((current) => withIdea(current, messageId, patch));
  const postedToday = (at) => store.read().ideas.recent.filter((entry) => entry.at >= startOfDay(at)).length;

  function proposed() {
    const { messages, ideas } = store.read();
    return [...ideas.recent, ...ideas.held, ...messages.flatMap((message) => (message.kind === "idea" && message.idea ? [message.idea] : []))];
  }
  const known = (idea) => proposed().some((entry) => sameIdea(entry, idea));

  /** The titles Angelo already proposed in a Project, newest last, whatever the owner said to them. */
  const titles = (projectPath) => [...new Set(proposed().flatMap((entry) => (entry.projectPath === projectPath ? [entry.title] : [])))].slice(-TITLES_MAX);

  /** When an idea may be posted: now, the end of quiet hours, or tomorrow once today's are used up. */
  function whenToShow(at) {
    const config = settings();
    const quiet = ideaShowAt(config.ideasQuiet, at);
    if (postedToday(at) < config.ideasPerDay) return quiet;
    return Math.max(quiet, ideaShowAt(config.ideasQuiet, startOfDay(at, 1)));
  }

  /**
   * Posts the entries as idea messages (after `intro`, a plain message from Angelo, when given) and takes them off the
   * waiting list in one write, then notifies: once for the whole batch, else per idea.
   */
  function publish(entries, at, intro = null) {
    const posts = entries.map((entry) => ideaPost(entry, at));
    const ids = new Set(entries.map((entry) => entry.id));
    const opening = intro ? [{ id: randomUUID(), at, role: "bot", kind: "text", text: intro, taskId: null, images: 0, pending: false, brief: null }] : [];
    store.update((current) => ({
      ...current,
      messages: [...current.messages.filter((message) => !(message.kind === "idea" && ids.has(message.idea?.id))), ...opening, ...posts],
      ideas: {
        ...current.ideas,
        held: current.ideas.held.filter((entry) => !ids.has(entry.id)),
        recent: [...current.ideas.recent, ...entries.map(({ title, projectPath }) => ({ title, projectPath, at }))],
      },
    }));
    const config = settings();
    if (!config.ideasNotify) return posts;
    if (posts.length > 1) notify(opening[0] ?? posts[0], { title: `${config.name} has ${posts.length} ideas` });
    else for (const post of posts) notify(post, { title: `${config.name} has an idea` });
    return posts;
  }

  /** Posts the idea, or holds it for the end of quiet hours or for tomorrow once today's are used up. */
  function propose({ text, title, brief, detail = null }, { source, projectPath = null, fromTaskId = null, after = null }) {
    if (!takesIdeas(settings(), source)) return { status: "disabled" };
    if (known({ title, projectPath })) return { status: "duplicate" };
    const entry = { id: randomUUID(), title, brief, detail, after, text, source, projectPath, fromTaskId };
    const at = now();
    const showAt = whenToShow(at);
    if (showAt <= at) return { status: "posted", messageId: publish([entry], at)[0].id };
    if (store.read().ideas.held.length >= IDEAS_WAITING_MAX) return { status: "full" };
    store.update((current) => ({ ...current, ideas: { ...current.ideas, held: [...current.ideas.held, { ...entry, showAt }] } }));
    return { status: "held", showAt };
  }

  /**
   * The scout's ideas as one batch: duplicates dropped, then as many as today's count and quiet hours allow posted in one
   * write after `intro(posted)`, the intro's text; the rest wait like any held idea. When none can post now the intro is skipped, since the held
   * ideas post one by one later without it.
   */
  function proposeBatch(entries, { intro }) {
    const config = settings();
    const fresh = [];
    for (const { text, title, brief, detail = null, source, projectPath = null, fromTaskId = null, after = null } of entries)
      if (takesIdeas(config, source) && !known({ title, projectPath }) && !fresh.some((entry) => sameIdea(entry, { title, projectPath })))
        fresh.push({ id: randomUUID(), title, brief, detail, after, text, source, projectPath, fromTaskId });
    const at = now();
    const quietEnd = ideaShowAt(config.ideasQuiet, at);
    const room = quietEnd > at ? 0 : Math.max(0, config.ideasPerDay - postedToday(at));
    const posting = fresh.slice(0, room);
    const waiting = fresh.slice(room);
    const showAt = room === 0 ? whenToShow(at) : ideaShowAt(config.ideasQuiet, startOfDay(at, 1));
    const space = Math.max(0, IDEAS_WAITING_MAX - store.read().ideas.held.length);
    if (posting.length) publish(posting, at, intro(posting));
    const held = waiting.slice(0, space);
    if (held.length)
      store.update((current) => ({ ...current, ideas: { ...current.ideas, held: [...current.ideas.held, ...held.map((entry) => ({ ...entry, showAt }))] } }));
    return { posted: posting.length, held: held.length, dropped: entries.length - posting.length - held.length };
  }

  /**
   * Outside quiet hours, posts waiting ideas as far as today's count allows: new ones at once, the ones the owner put
   * off once their day comes. Ideas from a source the owner turned off keep waiting.
   */
  function tick() {
    const config = settings();
    if (!config.enabled) return;
    const at = now();
    const room = config.ideasPerDay - postedToday(at);
    if (room <= 0 || inQuietHours(config.ideasQuiet, at)) return;
    const due = store.read().ideas.held.filter((entry) => takesIdeas(config, entry.source) && (!entry.again || entry.showAt <= at));
    if (due.length) publish(due.slice(0, room), at);
  }

  function later(message) {
    const waiting = store.read().ideas.held.filter((entry) => entry.id !== message.idea.id).length;
    if (waiting >= IDEAS_WAITING_MAX) throw new Error("Too many ideas are already waiting for tomorrow. Answer one of them first.");
    const askAt = ideaTomorrow(settings().ideasQuiet, now());
    store.update((current) => {
      const next = withIdea(current, message.id, { status: "later", askAt });
      return { ...next, ideas: { ...next.ideas, held: [...next.ideas.held, { ...message.idea, text: message.text, showAt: askAt, again: true }] } };
    });
  }

  function accept(message, said = "Do it", extra = "", sent = {}) {
    const taskId = randomUUID();
    setIdea(message.id, { status: "accepted", taskId, askAt: null });
    try {
      startTask(message, { taskId, said, extra, ...sent });
    } catch (error) {
      if (message.idea.status === "later") later(message);
      else setIdea(message.id, { status: "open", taskId: null, askAt: null });
      throw error;
    }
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
    store.update((current) => ({
      ...withIdea(current, message.id, { status: "never", askAt: null }),
      memory: { ...current.memory, notes: [...current.memory.notes, note], updatedAt: at },
    }));
  }

  function reopen(message) {
    const { idea } = message;
    if (idea.status === "accepted") {
      const task = store.task(idea.taskId);
      const cancelled = store.read().messages.some((entry) => entry.kind === "cancelled" && entry.taskId === idea.taskId);
      if (!task && !cancelled) throw new Error("This idea's task is gone, and it may have run. Ask Angelo for it again if you still want it.");
      if (task && !canRetractSuggestion(task)) throw new Error("That task has already started. Open it in Angelo.");
      store.update((current) => ({
        ...current,
        tasks: current.tasks.filter((entry) => entry.id !== idea.taskId),
        messages: current.messages.filter((entry) => entry.taskId !== idea.taskId),
      }));
    }
    if (idea.status === "never") {
      const text = neverNote(idea.title);
      store.update((current) => ({
        ...current,
        memory: {
          ...current.memory,
          notes: current.memory.notes.filter((note) => !(note.source === LEARNED_SOURCE && note.text === text && note.project === idea.projectPath)),
          updatedAt: now(),
        },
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
    else if (action === "later") later(message);
    else if (action === "never") never(message);
    else throw new Error("Unknown idea action.");
    return ideaMessage(message.id)?.idea ?? null;
  }

  /** The idea a message without a quote answers: the newest message, unless Angelo is still waiting for another answer. */
  function unquotedTarget() {
    const { messages } = store.read();
    return messages.at(-1)?.kind === "idea" && !askedSomething(messages, store.task) ? messages.at(-1) : null;
  }

  /**
   * A typed yes or no to an idea: to the one it quotes, or to the newest message when that is an open idea. Returns
   * `{ taskId }` (null after a no), or null when it decided nothing and the message goes to Angelo as usual. A yes or no
   * said on a `call` gets a short answer the call speaks.
   */
  function reply(words, replyTo, { sentAs = null, call = null } = {}) {
    const target = replyTo ? ideaMessage(replyTo) : unquotedTarget();
    if (!target?.idea || !LIVE.has(target.idea.status)) return null;
    const decided = ideaReply(words, { quoted: Boolean(replyTo) && !call });
    if (!decided) return null;
    if (decided.action === "accept") return { taskId: accept(target, words, decided.rest, { sentAs, call }) };
    const said = store.addMessage({
      role: "user",
      text: words,
      replyTo: { id: target.id, text: target.idea.title },
      ...(sentAs && { sentAs }),
      ...(call && { call }),
    });
    if (call && said) store.addMessage({ role: "bot", text: IDEA_SPOKEN[settings().callLanguage === "pt" ? "pt" : "en"].no, answers: said.id });
    setIdea(target.id, { status: "dismissed", askAt: null });
    return { taskId: null };
  }

  return { propose, proposeBatch, resolve, reply, tick, titles };
}

module.exports = { createIdeas, neverNote };
