const { openChoice } = require("@milagre/shared/orchestrator-thread");
const { parseDirectRun } = require("@milagre/shared/direct-run");
const { taskPermissionMode } = require("@milagre/shared/orchestrator");
const { parseAnalysis, resolveAnalysis } = require("./analysis.cjs");
const { checkedImages, keepMessageImages } = require("./images.cjs");
const { withoutRoutingMentions } = require("./mentions.cjs");
const { executionMode, outsideGrant } = require("./execution-grant.cjs");
const { raisesMode } = require("../agents/permissions.cjs");
const { checkedVideos, withVideos } = require("./videos.cjs");

async function runDirectMessage({ direct, prompt, images, videos, options, ports, store, say }) {
  if (options?.execution === true) throw new Error("Choose a direct provider or an execution task, not both.");
  if (options?.analysis !== undefined) throw new Error("Choose a direct provider or an analysis selection, not both.");
  if (direct.context) throw new Error("Include the work after a colon, or send this from the Chat whose work you want to continue.");
  const chat = await ports.runDirect({ ...direct, prompt: withVideos(direct.prompt, videos), images, permissionMode: options?.permissionMode });
  const message = say({ role: "user", text: prompt.trim(), images: images.length, videos });
  if (images.length && message) keepMessageImages(ports.messageImages, store, message.id, images);
  say({ role: "bot", text: `Started a Chat with ${chat.provider} (${chat.model}). Find it in the sidebar.` });
  return chat;
}

function replyProjects(task) {
  if (!task.remoteComputerId) return task.projectPath ? [task.projectPath] : [];
  return task.executionGrant?.projectPaths ?? null;
}

function assertReplyGrant(task, grant) {
  if (!grant) return;
  const projects = replyProjects(task);
  const outside = projects === null || (projects === "*" ? grant.projectPaths !== "*" : projects.some((projectPath) => outsideGrant(grant, projectPath)));
  if (outside || raisesMode(task.permissionMode, grant.permissionMode))
    throw new Error("That task runs beyond this Chat's Projects or permission mode, so only the owner can reply to it.");
}

const checkedAttachments = (options, ports) => ({ images: checkedImages(options?.images), videos: checkedVideos(options?.videos, ports.uploadsRoot?.()) });
const attachedAsk = (videos) => (videos.length ? "Look at the attached video." : "Look at the attached images.");

const timeWords = new Set(
  "only just in over during for from since the within last past today yesterday this hours hour days day weeks week months month years year no nos na nas desde hoje ontem ultima ultimas ultimo ultimos hora horas dia dias semana semanas mes meses ano anos".split(
    " ",
  ),
);

function isTimeWindow(text) {
  const words = text
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[.?!]+$/, "")
    .split(/\s+/);
  return (
    words.some((word) => /^(?:today|yesterday|hoje|ontem|hours?|days?|weeks?|months?|years?|horas?|dias?|semanas?|mes|meses|anos?)$/.test(word)) &&
    words.every((word) => timeWords.has(word) || /^\d+$/.test(word))
  );
}

function scopeQuestion(messages, parent) {
  if (!parent.choices.some((choice) => /\b(?:prs?|pull requests?)\b/i.test(choice))) return null;
  let at = messages.findIndex((message) => message.role === "user" && message.id === parent.answers);
  const parts = [];
  while (at >= 0) {
    const turn = messages[at];
    parts.unshift(turn.text);
    if (/\b(?:merged|mergead[oa]s?)\b/i.test(turn.text)) return parts.join("\n");
    if (!isTimeWindow(turn.text)) return null;
    const earlier = messages.slice(0, at);
    const quote = turn.replyTo && earlier.find((message) => message.id === turn.replyTo.id);
    const target = quote?.role === "bot" ? quote.answers : quote?.id;
    at = earlier.findLastIndex((message) => message.role === "user" && !message.routine && (!turn.replyTo || message.id === target));
  }
  return null;
}

function replySelection(messages, replyTo, text) {
  const open = openChoice(messages);
  const parent = messages.find((message) => message.id === (replyTo ?? open));
  if (replyTo && !parent) throw new Error("The message you replied to is no longer available.");
  const words = (value) =>
    value
      .trim()
      .replace(/[.!?]+$/, "")
      .toLowerCase();
  const label = parent?.choices?.find((choice) => words(choice) === words(text));
  if (!label) return { quoted: replyTo ? parent : null };
  if (parent.id !== open) throw new Error("This choice is no longer open.");
  if (parent.answers && !messages.some((message) => message.id === parent.answers)) throw new Error("The original question is no longer available.");
  return { quoted: parent, label, originalScope: scopeQuestion(messages, parent) };
}

function messageIntent(messages, options, words) {
  const execution = options.execution === true;
  const quoted = !execution && options.replyTo ? replySelection(messages, options.replyTo, words) : {};
  if (quoted.label && options.analysis === undefined) return { selection: quoted };
  const direct = !quoted.label && parseDirectRun(words);
  if (direct) return { direct };
  const requested = parseAnalysis(words, options.analysis);
  const selection = execution || requested || options.replyTo ? { quoted: quoted.quoted } : replySelection(messages, null, words);
  return { requested, selection };
}

/** An id an app sent along, such as its call or the temporary id it showed the message under. */
const shortId = (value) => (typeof value === "string" && value ? value.slice(0, 64) : null);

/**
 * The owner's own yes or no to one of Angelo's ideas, typed, or said on a call right after it asked about that idea; never
 * other speech on a call, an MCP send, an analysis or a message with attachments.
 */
function answerIdea(ideas, prompt, options, typed) {
  if (!ideas || !typed || typeof prompt !== "string" || !prompt.trim()) return null;
  if (options.execution === true || options.analysis !== undefined || options.images?.length || options.videos?.length) return null;
  const call = shortId(options.call);
  const asked = call ? shortId(options.idea) : (options.replyTo ?? null);
  if (call && !asked) return null;
  return ideas.reply(prompt.trim(), asked, { sentAs: shortId(options.sentAs), call });
}

function createTaskSend({ store, settings, ports, addTask, now, learning, flow, access, callTimings = null, ideas = null }) {
  const { say, routeAndStart } = flow;
  const callTurns = new Map();
  const handoffs = new Map();
  /**
   * A call's messages are routed one after another, each once the one before is decided: speech cut at a pause then
   * sees the task or reply its first half made, so it can join that task instead of starting another.
   */
  function routeTurn(call, taskId, messageId) {
    if (!call) return routeAndStart(taskId, messageId);
    const before = callTurns.get(call) ?? Promise.resolve();
    let decided = () => {};
    const turn = new Promise((resolve) => {
      decided = resolve;
    });
    callTurns.set(call, turn);
    void turn.then(() => callTurns.get(call) === turn && callTurns.delete(call));
    return before.then(() => routeAndStart(taskId, messageId, decided)).finally(decided);
  }
  /**
   * A Run of an Angelo Routine: its prompt always becomes a task (never a chat reply, a lookup or a follow-up), routed
   * and briefed like the owner's own message, and the thread names the Routine that sent it.
   */
  async function sendFromRoutine(prompt, { routineId, runId, name, permissionMode, executionGrant = null }) {
    if (!settings().enabled) throw new Error("Turn Angelo on in Settings › Church first.");
    const words = typeof prompt === "string" ? prompt.trim().slice(0, 20000) : "";
    if (!words) throw new Error("The Routine has no prompt.");
    if (![routineId, runId, name].every((field) => typeof field === "string" && field)) throw new Error("A Routine Run needs its Routine.");
    const routine = { routineId, runId, name: name.slice(0, 80) };
    const mode = executionMode(taskPermissionMode(settings().permissionMode, permissionMode), executionGrant);
    const taskId = addTask(words, mode, [], settings().outcome, words, null, { routine, ...(executionGrant ? { executionGrant } : {}) });
    const message = say({ role: "user", text: words, taskId, pending: true, routine: { routineId: routine.routineId, name: routine.name } });
    void learning.after(routeAndStart(taskId, message?.id ?? null), null);
    return store.task(taskId);
  }
  /** A handoff that failed before its Chat got a message, run again from where it stopped: its route when it has one. */
  function restart(task) {
    store.updateTask(task.id, () => ({ state: "routing", step: null, error: null }));
    return task.projectPath ? flow.go(task.id) : routeAndStart(task.id);
  }
  /**
   * An MCP execution handoff answers once Angelo has decided where it runs, so the Chat that sent it hears about an
   * approval it needs or a task that didn't start. A retry of the same request joins it, or restarts it if it never ran.
   */
  function handOff(handoff, taskId, routed) {
    const run = routed.then(() => store.task(taskId)).finally(() => handoffs.delete(handoff.key));
    if (handoff.key) handoffs.set(handoff.key, run);
    return run;
  }
  function rejoin(handoff) {
    if (handoffs.has(handoff.key)) return handoffs.get(handoff.key);
    const task = store.read().tasks.find((entry) => entry.handoff === handoff.key);
    if (!task) return null;
    if (task.state !== "failed" || task.sessionId !== null || task.remoteTaskId) return Promise.resolve(task);
    access.bind(task.id, handoff.requestAccess);
    return handOff(handoff, task.id, restart(task));
  }
  /** `typed` says the owner wrote this in an app: only then can it answer an idea. */
  async function send(prompt, options = {}, executionGrant = null, handoff = null, { typed = false } = {}) {
    const ideaAnswer = settings().enabled ? answerIdea(ideas, prompt, options ?? {}, typed) : null;
    if (ideaAnswer) return ideaAnswer.taskId ? store.task(ideaAnswer.taskId) : null;
    if (!handoff || handoff.wait === false)
      return sendNew(prompt, options, executionGrant, { key: null, requestAccess: handoff?.requestAccess ?? null, wait: false });
    return (handoff.key && rejoin(handoff)) || sendNew(prompt, options, executionGrant, { ...handoff, wait: true });
  }
  async function sendNew(prompt, options, executionGrant, handoff) {
    const { images, videos } = checkedAttachments(options, ports);
    const attached = images.length + videos.length;
    const execution = options?.execution === true;
    if (typeof prompt !== "string" || (!prompt.trim() && !attached)) throw new Error("Type what you need first.");
    const words = prompt.trim() || attachedAsk(videos);
    const { selection, direct, requested } = messageIntent(store.read().messages, options ?? {}, words);
    if (direct) return runDirectMessage({ direct, prompt, images, videos, options, ports, store, say });
    if (!settings().enabled) throw new Error("Turn Angelo on in Settings › Church first.");

    if (execution && (requested || options.replyTo)) throw new Error("An execution task cannot also select analysis or reply to an existing task.");
    const analysis = requested ? await resolveAnalysis(requested.selection, ports.models) : null;
    const { quoted } = selection;
    const request = selection.originalScope ? selection.originalScope + "\nSelected scope: " + selection.label : words;
    const replyTo = quoted ? { id: quoted.id, text: quoted.text.slice(0, 200) } : null;
    const target = !selection.label && quoted?.taskId ? store.task(quoted.taskId) : null;
    if (!analysis && target && !attached && prompt.trim() && ["needs-answer", "waiting", "started"].includes(target.state)) {
      assertReplyGrant(target, executionGrant);
      return learning.after(flow.actions.replyToTask(target, prompt.trim().slice(0, 20000), replyTo), { text: prompt.trim(), at: now() });
    }
    const taskId = addTask(
      withVideos(withoutRoutingMentions(requested?.prompt ?? request), videos),
      executionMode(taskPermissionMode(settings().permissionMode, options?.permissionMode), executionGrant),
      images,
      analysis ? "reply" : settings().outcome,
      withVideos(request, videos),
      analysis,
      { execution, executionGrant, handoff: handoff.key, videos, scopeQuestion: attached ? null : selection.originalScope },
    );
    access.bind(taskId, handoff.requestAccess);
    const call = shortId(options?.call);
    const sentAs = shortId(options?.sentAs);
    const message = say({
      role: "user",
      text: prompt.trim(),
      taskId,
      images: images.length,
      videos,
      pending: true,
      replyTo,
      call,
      ...(sentAs && { sentAs }),
    });
    if (call && message) {
      callTimings?.begin(message.id, message.at);
      flow.holdEffects(message.id, options?.holdMs);
      flow.promise(message.id, options);
    }
    if (images.length && message) keepMessageImages(ports.messageImages, store, message.id, images);
    const routed = learning.after(routeTurn(call, taskId, message?.id ?? null), message);
    return handoff.wait ? handOff(handoff, taskId, routed) : store.task(taskId);
  }
  return { send, sendFromRoutine };
}

module.exports = { createTaskSend };
