const { chatLink } = require("@milagre/shared/chat-link");
const { projectMentionTokens } = require("@milagre/shared/prompt-parts");
const { mentionedProject } = require("@milagre/shared/prompt-mentions");
const { projectOfKey } = require("@milagre/shared/agent-runs");
const { speakableDraft, speechSentences, spokenAnswer, unsaid } = require("@milagre/shared/orchestrator-voice");
const { leadStatus, WORKING_DECIDING } = require("@milagre/shared/orchestrator-thread");
const { providerName } = require("@milagre/shared/providers");
const { ORCHESTRATOR_MAX_PROMPT, ORCHESTRATOR_MAX_VIDEOS } = require("@milagre/shared/orchestrator");
const { prepareRoute, routeTask } = require("./router.cjs");
const { cancelledLines, conversationLines, earlierLines, notesFor } = require("./recall.cjs");
const { keepLeadingSkill, placeableRoute, withoutRoutingMentions } = require("./mentions.cjs");
const { changeTaskChecks } = require("./checks.cjs");
const { JOINS_IMAGES, joinImages, MAX_TASK_IMAGES, savedImages } = require("./images.cjs");
const { reactQuietly } = require("./reactions.cjs");
const { createFirstReply, openIdeas, prepareTriage, quickEligible } = require("./call-triage.cjs");

const ROUTED_TASKS = 20;
const ANSWER_LIMIT = 2000;
const WARM_MS = 20_000;
const BOARD_MS = 1500;
const STATUSES_MS = 2500;

/** A task that hasn't started, in the words the router reads statuses in. */
function beforeStart(task) {
  if (task.state === "routing") return "being set up from what they just said, not started yet";
  if (task.state === "waiting") return task.startAt == null ? "waiting for them to start it, not started yet" : "about to start, not started yet";
  if (task.state === "needs-answer") return `needs you: asking ${task.question?.text ?? "a question"} before it starts`;
  if (task.state === "needs-project") return "needs you: which Project it is for, before it starts";
  return task.state;
}

function taskLines(tasks, projects, statuses = new Map()) {
  const names = new Map(projects.map((project) => [project.path, project.name]));
  return tasks.map((task) =>
    [task.id, task.title, statuses.get(task.id) ?? beforeStart(task), names.get(task.projectPath) ?? "no Project yet", task.provider]
      .filter(Boolean)
      .join(" | "),
  );
}

function replyPrompt(replyTo, text) {
  return replyTo ? `Replying to the message "${replyTo.text}": ${text}` : text;
}

function routingNotes(store, asked, projects) {
  return notesFor(store.read().memory.notes, asked, (note) =>
    note.project ? `[${projects.find((project) => project.path === note.project)?.name ?? note.project}] ${note.text}` : note.text,
  );
}

/** A message the router answered without a task: its placeholder task goes, and the message points at `targetId`. */
function dropRouted({ store, ports }, taskId, messageId, targetId) {
  store.update((current) => ({
    ...current,
    tasks: current.tasks.filter((entry) => entry.id !== taskId),
    messages: current.messages.map((message) => (message.id === messageId ? { ...message, taskId: targetId } : message)),
  }));
  ports.images.drop(taskId);
}

/** A reply for a task the router didn't word, which says why when its model couldn't read the message; spoken too on a call. */
function tellTask({ reply, drafting, route, router }, taskId, kind, plain, after = "") {
  const text = route.reply ?? (route.failed ? `${plain} ${providerName(router?.provider ?? "")} couldn't read it (${route.failed})${after}.` : plain);
  drafting?.rest(text);
  reply({ role: "bot", kind: route.brief ? "brief" : kind, taskId, text, brief: route.brief });
}

/** The message's working line while the router model decides what it asks for. */
function deciding(store, said) {
  if (said?.pending) store.updateMessage(said.id, () => ({ status: WORKING_DECIDING }));
}

/** The conversation side of a task: the reply and brief for each message, the question before starting, the wait-before-start window, and the events it leaves in the conversation. */
/** A Routine Run or explicit execution request always becomes a task, even when the router chose an answer or follow-up. */
function requiredTask(routed, task) {
  if (!task.routine && !task.execution) return routed;
  if (routed.intent === "task" && (!task.execution || routed.brief)) return routed;
  const title = routed.intent === "task" || !task.execution ? routed.title || task.title : task.title;
  const brief = task.execution ? { title, summary: task.prompt.slice(0, 600), assumptions: [], checks: [], prompt: task.prompt } : null;
  return { ...routed, intent: "task", title, reply: null, brief, question: routed.intent === "task" ? routed.question : null };
}

/** On a call, the reply's finished sentences as the router writes them, so the voice can start before it is done. */
function createReplyDrafts({ store, ports, calls }) {
  /** The voice the call speaks in, from the app that warmed it, so the host can make its lines ahead. */
  let callVoices = null;
  function speakAhead(text) {
    if (callVoices && text.trim()) ports.speakAhead?.(speechSentences(text), callVoices);
  }
  function draftReply(messageId) {
    let kept = "";
    const draft = ({ text, closed }) => {
      if (text) calls?.stamp(messageId, "first word");
      const done = speakableDraft(text, closed);
      if (done.length <= kept.length) return;
      const added = done.startsWith(kept) ? done.slice(kept.length) : done;
      kept = done;
      calls?.stamp(messageId, "first sentence");
      store.updateMessage(messageId, (message) => (message.pending ? { replyDraft: done } : {}));
      speakAhead(added);
    };
    /** The reply's sentences its draft didn't have, which the call speaks once the reply lands. */
    draft.rest = (reply) => speakAhead(unsaid(spokenAnswer(reply ?? ""), kept));
    return draft;
  }
  return {
    draftReply,
    useVoices: (voices) => {
      callVoices = voices;
    },
  };
}

/** The thread's event for a task that just started or failed to, or null. */
function startEvent(task, answers) {
  if (task?.state === "started" && !task.limit && task.review) {
    const link = task.projectPath && task.sessionId != null ? chatLink(task) : null;
    return {
      role: "bot",
      taskId: task.id,
      kind: "text",
      text: link ? `Review started. Follow its Chat: ${link}` : "Review started. Open the task to follow it.",
      answers,
    };
  }
  if (task?.state === "started" && !task.limit)
    return {
      role: "event",
      kind: "started",
      taskId: task.id,
      text: `Started ${task.title} with ${task.provider ?? "an agent"}${task.model ? ` (${task.model})` : ""}`,
    };
  if (task?.state === "failed") return { role: "event", kind: "failed", taskId: task.id, text: task.error ?? "Couldn't start this task", answers };
  return null;
}

/** A follow-up's videos join the task it continues; their paths go to that task's Chat with its words. */
function joinVideos(store, target, videos = []) {
  if (videos.length) store.updateTask(target.id, (current) => ({ videos: [...(current.videos ?? []), ...videos].slice(0, ORCHESTRATOR_MAX_VIDEOS) }));
  return videos.map((video) => video.path);
}

async function deliverAnswer(assistant, project, route, { task, messageId, config, history, drafting, projects, decided, images }, store) {
  const request = {
    messageId,
    text: task.request ?? task.prompt,
    images,
    permissionMode: task.permissionMode,
    spoken: drafting ? config.callLanguage : null,
    conversation: conversationLines(history),
    status: leadStatus(route.reply),
    rest: drafting?.rest ?? null,
  };
  const pinned = task.scopeProjectPath ? projects.find((item) => item.path === task.scopeProjectPath) : route.lookupProject;
  if (task.scopeQuestion && pinned && !task.scopeProjectPath) store.updateTask(task.id, () => ({ scopeProjectPath: pinned.path }));
  await (project
    ? assistant.run({ ...request, project })
    : assistant.ask({
        ...request,
        projects,
        lookupProject: pinned,
        existingOnly: !pinned && Boolean(task.scopeQuestion && (task.scopeProjectPath || projectMentionTokens(task.scopeQuestion).length)),
        retryable: Boolean(task.scopeQuestion),
        onAccepted: task.scopeQuestion ? decided : null,
      }));
}

function lookupMessage(store, taskId) {
  return store.read().messages.find((entry) => entry.role === "user" && entry.taskId === taskId);
}

function resumeLookup(store, taskId) {
  const message = lookupMessage(store, taskId);
  if (!message) throw new Error("The original lookup message is no longer available.");
  store.updateMessage(message.id, () => ({ pending: true, status: WORKING_DECIDING, replyDraft: null }));
  return message.id;
}

function cancelSavedLookup({ store, ports, settle, say }, chatId, { clientMessageId: messageId, body: text }) {
  const { assistant, messages } = store.read();
  if (!assistant || ports.chatKey(assistant.projectPath, assistant.sessionId) !== chatId) return;
  const original = messages.find((message) => message.id === messageId && message.role === "user");
  const task = original?.taskId && store.task(original.taskId);
  if (!task?.scopeQuestion) return;
  settle(messageId);
  if (!messages.some((item) => item.answers === messageId && item.role === "bot" && item.text === text)) say({ role: "bot", text, answers: messageId });
  dropRouted({ store, ports }, task.id, messageId, null);
}

function restoreTasks(store, schedule, settle) {
  for (const task of store.read().tasks) {
    if (task.state === "waiting" && task.startAt !== null) schedule(task.id, task.startAt);
    if (task.scopeQuestion && task.state === "routing") {
      settle(lookupMessage(store, task.id)?.id);
      store.updateTask(task.id, () => ({ state: "failed", error: "Milagre restarted during the lookup. Retry to continue." }));
    }
  }
}

/**
 * Words and photos only reach a Chat the owner chose. A follow-up whose task is being rerouted, or was (even back to the
 * same place) while the router read it, waits for the owner to pick a Project; one whose photos can't go, to another
 * computer, past a waiting task's cap or with words its prompt can't keep, starts a task of its own, and so does a photo
 * message the router would run in a Project the owner didn't name with `@project:`.
 */
function standAlone({ store, others, rerouting }, task, routed, projects) {
  if (routed.intent === "run" && task.images && mentionedProject(task.request ?? task.prompt, projects)?.path !== routed.projectPath)
    return { ...routed, intent: "task", reply: null };
  if (routed.intent !== "followup") return routed;
  const target = store.task(routed.followUp);
  const seen = others.find((entry) => entry.id === routed.followUp);
  const changed = (key) => seen?.[key] && seen[key] !== target?.[key];
  const moved =
    target &&
    (rerouting.has(target.id) ||
      (seen &&
        (changed("projectPath") ||
          changed("role") ||
          changed("sessionId") ||
          (seen.remoteComputerId ?? null) !== (target.remoteComputerId ?? null) ||
          (seen.reroutes ?? 0) !== (target.reroutes ?? 0))));
  if (moved) return { ...routed, intent: "task", title: routed.title || task.title, reply: null, projectPath: null, moved: target.title };
  const said = task.request ?? task.prompt;
  const asked = target?.state === "needs-answer" && target.question;
  const added = asked ? `${target.question.text} ${said.trim()}` : said;
  const words = `${target?.prompt}\n\n${added}`.length > ORCHESTRATOR_MAX_PROMPT || (asked && said.trim().length > ANSWER_LIMIT);
  const full = task.images && JOINS_IMAGES.includes(target?.state) && ((target.images ?? 0) + task.images > MAX_TASK_IMAGES || words);
  return (task.images && target?.remoteTaskId) || full ? { ...routed, intent: "task", reply: null } : routed;
}

const notPassed = (task, error) => ({
  role: "bot",
  taskId: task.id,
  text: `I couldn't pass that to ${task.title} (${error?.message ?? error}). Open its Chat to reply there.`,
});

/** A follow-up's words, videos and photos go to the task it continues: its question, its prompt while it waits, or its Chat. */
function passFollowUp({ store, actions, messageTask, reply }, target, { task, text, messageId, images, told }) {
  const files = joinVideos(store, target, task.videos);
  if (target.state !== "started") return actions.replyToTask(target, text, null, true, messageId, null, files, images);
  return messageTask(target.id, text, files, images).then(
    () => reply({ role: "bot", taskId: target.id, text: told ?? `Sent to ${target.title}.` }),
    (error) => reply(notPassed(target, error)),
  );
}

/** What Angelo asks when a task waits for its Project: always for a follow-up whose task moved, else when the router named none and the owner wants to be asked. */
function projectQuestion(route, projects, config) {
  if (route.moved) return `${route.moved} moved while I read this. Which Project is it for?`;
  return !route.projectPath && projects.length !== 1 && config.whenUnsure === "ask" ? "Which Project is this for?" : null;
}

/** What the router model reads for a message: the request, the conversation around it, the tasks and Projects. */
function routerRequest({ store, ports, config, task, taskId, said, asked, history, projects, tasks, services, first, voiced }) {
  return {
    prompt: task.scopeQuestion ?? replyPrompt(said?.replyTo, task.analysis ? task.prompt : asked),
    spoken: said?.call ? config.callLanguage : null,
    answeredPrScope: Boolean(task.scopeQuestion),
    videos: task.videos?.length ?? 0,
    onReply: voiced,
    promised: first?.handoff ?? null,
    projects,
    roles: config.roles,
    notes: routingNotes(store, asked, projects),
    call: ports.routerCall(config.router),
    conversation: conversationLines(history),
    earlier: earlierLines(history, asked),
    tasks,
    cancelled: cancelledLines(history),
    photos: task.images ?? 0,
    images: task.images ? (ports.images.load(taskId) ?? []) : [],
    name: config.name,
    services,
  };
}

function routeForTask(task, routed, projects, computer, seen) {
  const route = task.analysis
    ? {
        ...routed,
        intent: "task",
        role: "research",
        title: task.title,
        brief: null,
        question: null,
        reply: routed.projectPath || projects.length === 1 ? `Analyzing with ${task.analysis.provider} (${task.analysis.model}).` : null,
      }
    : placeableRoute(requiredTask(standAlone(seen, task, routed, projects), task), task.request ?? task.prompt, computer);
  const pinned = task.pinnedProjectPath ?? (task.sourceChatId ? projectOfKey(task.sourceChatId) : null);
  if (pinned && projects.some((project) => project.path === pinned)) route.projectPath = pinned;
  return route;
}

/**
 * The owner's Stop on a message Angelo still works on: its lookup stops and no late reply lands, a route still being
 * decided is dropped, and the next message of the same call doesn't wait for it.
 */
function createStops({ store, ports, settle, say, assistant, now }) {
  const stopped = new Set();
  const undecided = new Map();
  const holds = createEffectHolds(now);
  const dropped = (taskId, messageId) => {
    if (!stopped.has(messageId)) return false;
    dropRouted({ store, ports }, taskId, messageId, null);
    return true;
  };
  return {
    routing(messageId, decided) {
      if (messageId) undecided.set(messageId, decided);
    },
    routed(messageId, decided) {
      if (undecided.get(messageId) === decided) undecided.delete(messageId);
    },
    has: (messageId) => stopped.has(messageId),
    /** Whether the message was stopped while its route was decided: the task its route was for goes. */
    dropped,
    hold: holds.hold,
    /** Whether a call's early words were stopped while what their route sets off waited out the call's hold. */
    async heldBack(taskId, messageId, intent) {
      if (intent === "chat" || !(await holds.wait(messageId))) return false;
      return !store.task(taskId) || dropped(taskId, messageId);
    },
    /** False when nothing was pending for the message. */
    async stop(messageId) {
      const said = store.read().messages.find((message) => message.id === messageId && message.role === "user");
      if (!said?.pending) return false;
      stopped.add(messageId);
      undecided.get(messageId)?.();
      settle(messageId);
      say({ role: "event", kind: "cancelled", text: "Stopped", answers: messageId });
      await assistant?.stop(messageId);
      return true;
    },
  };
}

/** Longest hold a call may ask for, and the margin for its stop to cross the relay before the hold ends. */
const HOLD_MAX_MS = 3000;
const HOLD_MARGIN_MS = 600;

/**
 * A call sends words before it knows the caller has finished, so a route may answer them at once but anything it sets
 * off (a task, a run, a lookup) waits out the call's continuation hold: a caller who goes on talking stops the message
 * first, and the joined words are what start work. True from `wait` when it waited.
 */
function createEffectHolds(now) {
  const until = new Map();
  return {
    hold(messageId, holdMs) {
      const ms = Number(holdMs);
      if (messageId && Number.isFinite(ms) && ms > 0) until.set(messageId, now() + Math.min(ms, HOLD_MAX_MS) + HOLD_MARGIN_MS);
    },
    async wait(messageId) {
      const end = until.get(messageId);
      until.delete(messageId);
      if (!end) return false;
      if (end > now()) await new Promise((resolve) => setTimeout(resolve, end - now()));
      return true;
    },
  };
}

/** What a message is routed with, read ahead while a caller is still talking: Projects, task statuses and the board. */
function createRouteContext({ store, ports, settings, now, projectList, statuses, assistant, useVoices }) {
  /** The running Chats and open pull requests a call's first reply reads, or null without a fast model or when they don't come in time. */
  const readBoard = () =>
    ports.board && ports.triageCall?.(settings().router) ? ports.withTimeout(ports.board(), BOARD_MS).catch(() => null) : Promise.resolve(null);
  let warm = null;
  function warmCall(options = {}) {
    if (options.voices) useVoices(options.voices);
    const config = settings();
    prepareRoute(ports.routerCall?.(config.router), config.name);
    if (options.routerOnly) return;
    prepareTriage(ports.triageCall?.(config.router), config.name);
    if (warm && now() - warm.at < 3000) return;
    const recent = store.read().tasks.slice(-ROUTED_TASKS);
    warm = {
      at: now(),
      ids: recent.map((task) => task.id).join(),
      projects: projectList(),
      known: statuses ? statuses(recent) : Promise.resolve(new Map()),
      board: readBoard(),
    };
    warm.projects.catch(() => {});
    warm.known.catch(() => {});
  }
  /** The Projects and the statuses of the tasks the router sees, from warmCall when it read the same tasks moments ago; the board only for a call turn. */
  function routingContext(others, withBoard) {
    const recent = others.slice(-ROUTED_TASKS);
    const ready = warm && now() - warm.at < WARM_MS && warm.ids === recent.map((task) => task.id).join() ? warm : null;
    warm = null;
    const services = assistant && ports.serviceNames ? ports.serviceNames().catch(() => []) : [];
    const board = withBoard ? (ready?.board ?? readBoard()) : null;
    return Promise.all([ready?.projects ?? projectList(), ready?.known ?? (statuses ? statuses(recent) : new Map()), services, board]);
  }
  /** What a realtime call opens with and reads again on request: Projects, task statuses, the board and the conversation. */
  async function callBoard() {
    const tasks = store.read().tasks.filter((task) => !(task.scopeQuestion && task.state === "routing"));
    const recent = tasks.slice(-ROUTED_TASKS);
    const [projects, known, board] = await Promise.all([
      projectList(),
      statuses ? ports.withTimeout(statuses(recent), STATUSES_MS).catch(() => new Map()) : new Map(),
      ports.board ? ports.withTimeout(ports.board(), BOARD_MS).catch(() => null) : null,
    ]);
    const { messages } = store.read();
    return { projects, tasks: taskLines(recent, projects, known), ideas: openIdeas(messages, projects), board, conversation: conversationLines(messages) };
  }
  return { warmCall, routingContext, callBoard };
}

/** What a realtime call told the caller will happen, kept as the message's first reply; empty when it promised nothing. */
const promisedText = (options) => (typeof options?.promised === "string" ? options.promised.trim().slice(0, 400) : "");

/** A realtime call already said what will happen: that is the message's first reply, as a fast model's handoff would be. */
function createPromises(calls) {
  const promises = new Map();
  return {
    record: (messageId, options) => promises.set(messageId, promisedText(options)),
    take(messageId) {
      const promised = promises.get(messageId) || null;
      promises.delete(messageId);
      return promised;
    },
    keep(messageId, promised, reply) {
      calls?.routed(messageId, "handoff");
      reply({ role: "bot", text: promised });
      return { handoff: promised };
    },
  };
}

/** What the router's decision writes on its task. */
const routedFields = (route, task) => ({
  title: route.title,
  ...(route.review && { review: true }),
  ...(route.replyOnly && { outcome: "reply" }),
  role: route.role,
  reason: { ...task.reason, project: route.reason },
  ...(route.brief ? { prompt: keepLeadingSkill(task.request, withoutRoutingMentions(route.brief.prompt)), checks: route.brief.checks } : {}),
});

function createTaskFlow({
  store,
  ports,
  settings,
  now,
  starting,
  rerouting,
  timings,
  projectList,
  access,
  start,
  placeElsewhere,
  messageTask,
  statuses,
  assistant,
}) {
  const timers = new Map();
  const promises = createPromises(timings.calls);
  const say = (message) => (timings.calls?.answered(message.answers), store.addMessage({ at: now(), ...message }));

  function settle(messageId) {
    if (messageId && store.read().messages.some((message) => message.id === messageId && message.pending))
      store.updateMessage(messageId, () => ({ pending: false, replyDraft: null }));
  }

  const { draftReply, useVoices } = createReplyDrafts({ store, ports, calls: timings.calls });
  const stops = createStops({ store, ports, settle, say, assistant, now });
  const { warmCall, routingContext, callBoard } = createRouteContext({ store, ports, settings, now, projectList, statuses, assistant, useVoices });
  const firstReply = createFirstReply({
    store,
    ports,
    settings,
    calls: timings.calls,
    stops,
    settle,
    drop: (taskId, messageId) => dropRouted({ store, ports }, taskId, messageId, null),
  });

  function announce(task, answers = null) {
    const event = startEvent(task, answers ?? (task?.review ? lookupMessage(store, task.id)?.id : null));
    if (event) say(event);
    return task;
  }

  async function go(taskId) {
    clearTimeout(timers.get(taskId));
    timers.delete(taskId);
    const task = store.task(taskId);
    if (!task || task.remoteTaskId || starting.has(taskId) || (task.state !== "waiting" && task.state !== "routing")) return task;
    const route = { projectPath: task.projectPath, role: task.role, title: task.title, reason: task.reason.project };
    starting.add(taskId);
    store.updateTask(taskId, () => ({ state: "routing", step: null, startAt: null }));
    try {
      await access.allow(taskId, route.projectPath);
      const placed = await placeElsewhere(taskId, route).catch((error) => {
        if (task.sourceChatId) throw error;
        return null;
      });
      return announce(placed ? store.task(taskId) : await start(taskId, route));
    } catch (error) {
      store.updateTask(taskId, () => ({ state: "failed", step: null, error: String(error?.message ?? error).slice(0, 300) }));
      return announce(store.task(taskId));
    } finally {
      starting.delete(taskId);
    }
  }

  function schedule(taskId, at) {
    clearTimeout(timers.get(taskId));
    const timer = setTimeout(() => void go(taskId), Math.max(0, at - now()));
    timer.unref?.();
    timers.set(taskId, timer);
  }

  /** Starts a routed task now, after the owner's wait-before-start window when the Orchestrator briefed it, or holds it for Start now when auto-start is off. */
  function waitOrStart(taskId, briefed) {
    const { autoStart, startDelaySeconds: delay } = settings();
    if (!briefed || (autoStart && delay <= 0)) return go(taskId);
    const startAt = autoStart ? now() + delay * 1000 : null;
    timings.enter(taskId, "waiting");
    store.updateTask(taskId, () => ({ state: "waiting", startAt }));
    if (startAt !== null) schedule(taskId, startAt);
    return store.task(taskId);
  }

  /** A reply that needs no new task: a chat answer, the assistant Chat's lookup, a run in a Project's own Chat, or a message passed to an open task. */
  async function answered(route, context) {
    const { taskId, messageId, task, drafting, reply, projects, decided } = context;
    const text = task.request ?? task.prompt;
    const project = route.intent === "run" ? projects.find((entry) => entry.path === route.projectPath) : null;
    const images = savedImages(ports.images, task);
    if (assistant && (project || route.intent === "assist")) {
      if (!task.scopeQuestion) {
        dropRouted({ store, ports }, taskId, messageId, null);
        decided();
      }
      await deliverAnswer(assistant, project, route, { ...context, images }, store);
      if (task.scopeQuestion) dropRouted({ store, ports }, taskId, messageId, null);
      return true;
    }
    if (route.intent !== "chat" && route.intent !== "followup" && route.intent !== "assist") return false;
    settle(messageId);
    const target = route.intent === "followup" ? store.task(route.followUp) : null;
    dropRouted({ store, ports }, taskId, messageId, target?.id ?? null);
    if (!target) {
      drafting?.rest(route.reply);
      reply({ role: "bot", text: route.reply, taskIds: route.tasks ?? [], choices: route.choices ?? [] });
    } else await passFollowUp({ store, actions, messageTask, reply }, target, { task, text, messageId, images, told: route.reply });
    return true;
  }

  /** Routes a message's task and starts it; `decided` runs once the route is in the store, before the work it set off is done. */
  async function routeAndStart(taskId, messageId = null, decided = () => {}) {
    const task = store.task(taskId);
    if (!task) return null;
    stops.routing(messageId, decided);
    const reply = (message) => say({ ...message, answers: messageId });
    starting.add(taskId);
    timings.begin(taskId);
    try {
      if (task.scopeQuestion && !messageId) messageId = resumeLookup(store, taskId);
      const config = settings();
      const others = store.read().tasks.filter((entry) => entry.id !== taskId && !(entry.scopeQuestion && entry.state === "routing"));
      const said = store.read().messages.find((message) => message.id === messageId);
      const promised = promises.take(messageId);
      const drafting = !task.analysis && said?.call && messageId && !promised ? draftReply(messageId) : null;
      const [projects, known, services, board] = await routingContext(others, Boolean(drafting) && quickEligible(task, said));
      timings.enter(taskId, "router");
      timings.calls?.stamp(messageId, "context");
      const asked = task.request ?? task.prompt;
      const history = store.read().messages.filter((message) => message.id !== messageId);
      deciding(store, said);
      const tasks = taskLines(others, projects, known);
      const first = promised
        ? promises.keep(messageId, promised, reply)
        : await firstReply({ task, said, taskId, messageId, drafting, reply, projects, tasks, board, history });
      if (first?.answer || !store.task(taskId) || stops.dropped(taskId, messageId)) return null;
      const voiced = first ? null : drafting;
      const routed = await routeTask(routerRequest({ store, ports, config, task, taskId, said, asked, history, projects, tasks, services, first, voiced }));
      timings.calls?.routed(messageId, routed.intent);
      if (!store.task(taskId) || stops.dropped(taskId, messageId) || (await stops.heldBack(taskId, messageId, routed.intent))) return null;
      if (routed.reaction && said) reactQuietly(store, said.id, routed.reaction, now());
      timings.enter(taskId, "reply");
      const route = routeForTask(task, routed, projects, ports.remote?.thisMac?.() ?? null, { store, others, rerouting });
      if (await answered(route, { taskId, messageId, task, said, drafting: voiced, history, reply, config, projects, decided })) return null;
      if (!store.task(taskId)) return null;
      settle(messageId);
      const told = { reply, drafting: voiced, route, router: config.router };
      const base = routedFields(route, task);
      const unplaced = projectQuestion(route, projects, config);
      if (unplaced) {
        timings.enter(taskId, "waiting");
        store.updateTask(taskId, () => ({ ...base, state: "needs-project" }));
        tellTask(told, taskId, "needs-project", unplaced);
        return store.task(taskId);
      }
      store.updateTask(taskId, () => ({ ...base, projectPath: route.projectPath ?? projects[0].path }));
      tellTask(told, taskId, "text", route.review ? "Preparing the review task." : `On it: ${route.title}.`, ", so I matched the Project by keywords");
      await access.allow(taskId, store.task(taskId).projectPath);
      if (route.question) {
        timings.enter(taskId, "waiting");
        store.updateTask(taskId, () => ({ state: "needs-answer", question: route.question }));
        return store.task(taskId);
      }
      starting.delete(taskId);
      decided();
      return await waitOrStart(taskId, Boolean(route.brief));
    } catch (error) {
      settle(messageId);
      store.updateTask(taskId, () => ({ state: "failed", error: String(error?.message ?? error).slice(0, 300) }));
      return announce(store.task(taskId), messageId);
    } finally {
      starting.delete(taskId);
      decided();
      stops.routed(messageId, decided);
    }
  }

  restoreTasks(store, schedule, settle);

  const actions = {
    async answer(taskId, answer, replyTo = null, said = false, answers = null, reply = null, images = []) {
      const task = store.task(taskId);
      const label = typeof answer === "string" ? answer.trim().slice(0, ANSWER_LIMIT) : "";
      if (!task || task.state !== "needs-answer" || !task.question) return task;
      if (!label) throw new Error("Pick an answer or type one.");
      if (!said) say({ role: "user", kind: "answer", taskId, text: label, replyTo });
      joinImages(ports.images, store, taskId, images, (current) => ({
        prompt: `${current.prompt}\n\n${current.question.text} ${label}`,
        question: null,
        state: "routing",
      }));
      if (answers) say({ role: "bot", taskId, text: reply ?? `Got it. Starting ${task.title}.`, answers });
      return waitOrStart(taskId, true);
    },
    /** A reply to a task's own message goes to that task: it answers its question, joins its prompt while it waits, or reaches its Chat. */
    async replyToTask(task, text, replyTo, said = false, answers = null, reply = null, files = [], images = []) {
      const unsaved = (error) => {
        say({ role: "bot", taskId: task.id, text: `I couldn't add that to ${task.title} (${error?.message ?? error}). Send it again.`, answers });
        return store.task(task.id);
      };
      if (task.state === "needs-answer") return actions.answer(task.id, text, replyTo, said, answers, reply, images).catch(unsaved);
      if (task.state === "waiting" || task.state === "needs-project") {
        const startAt = task.state === "waiting" && task.startAt != null ? Math.max(task.startAt, now() + settings().startDelaySeconds * 1000) : null;
        try {
          joinImages(ports.images, store, task.id, images, (current) => ({ prompt: `${current.prompt}\n\n${text}`, ...(startAt === null ? {} : { startAt }) }));
        } catch (error) {
          return unsaved(error);
        }
        if (!said) say({ role: "user", taskId: task.id, text, replyTo });
        if (startAt !== null) schedule(task.id, startAt);
        say({ role: "bot", taskId: task.id, text: reply ?? `Added that to ${task.title} before it starts.`, answers });
        return store.task(task.id);
      }
      if (!said) say({ role: "user", taskId: task.id, text, replyTo });
      await messageTask(task.id, text, files, images).then(
        () => say({ role: "bot", taskId: task.id, text: reply ?? `Sent to ${task.title}.`, answers }),
        (error) => say({ ...notPassed(task, error), answers }),
      );
      return store.task(task.id);
    },
    /** Start now approves the card as shown, so Angelo runs its rule checks itself. */
    startNow: (taskId) => (store.task(taskId) && store.updateTask(taskId, () => ({ rulesApproved: true })), go(taskId)),
    /** The owner's edit to a waiting task's checks; like a reply, it gives them the full wait again before it starts. */
    changeChecks(taskId, change) {
      const task = changeTaskChecks(store, taskId, change);
      if (task.state === "waiting" && task.startAt != null) {
        const startAt = Math.max(task.startAt, now() + settings().startDelaySeconds * 1000);
        store.updateTask(taskId, () => ({ startAt }));
        schedule(taskId, startAt);
      }
      return store.task(taskId);
    },
    cancel(taskId) {
      const task = store.task(taskId);
      if (!task || !["waiting", "needs-answer", "needs-project"].includes(task.state)) return task;
      clearTimeout(timers.get(taskId));
      timers.delete(taskId);
      store.update((current) => ({ ...current, tasks: current.tasks.filter((entry) => entry.id !== taskId) }));
      ports.images.drop(taskId);
      say({ role: "event", kind: "cancelled", taskId, text: `Cancelled ${task.title}` });
      return null;
    },
  };
  function queueRemoved(chatId, entry, receipt) {
    if (stops.has(receipt?.clientMessageId)) return;
    if (receipt?.context?.kind !== "lookup-cancelled" || receipt.context.queueId !== entry.id || receipt.clientMessageId !== entry.clientMessageId) return;
    if (!assistant.cancelQueued(chatId, receipt.clientMessageId, receipt.body)) cancelSavedLookup({ store, ports, settle, say }, chatId, receipt);
  }

  return {
    say,
    announce,
    routeAndStart,
    go,
    warmCall,
    callBoard,
    actions,
    queueRemoved,
    stopMessage: stops.stop,
    holdEffects: stops.hold,
    promise: promises.record,
  };
}

module.exports = { createTaskFlow, taskLines, conversationLines };
