const { parseDirectRun } = require("@milagre/shared/direct-run");
const { taskPermissionMode } = require("@milagre/shared/orchestrator");
const { parseAnalysis, resolveAnalysis } = require("./analysis.cjs");
const { checkedImages, keepMessageImages } = require("./images.cjs");
const { withoutRoutingMentions } = require("./mentions.cjs");
const { executionMode } = require("./execution-grant.cjs");
const { checkedVideos, withVideos } = require("./videos.cjs");

async function runDirectMessage({ direct, prompt, images, videos, options, ports, store, say }) {
  if (direct.context) throw new Error("Include the work after a colon, or send this from the Chat whose work you want to continue.");
  const chat = await ports.runDirect({ ...direct, prompt: withVideos(direct.prompt, videos), images, permissionMode: options?.permissionMode });
  const message = say({ role: "user", text: prompt.trim(), images: images.length, videos });
  if (images.length && message) keepMessageImages(ports.messageImages, store, message.id, images);
  say({ role: "bot", text: `Started a Chat with ${chat.provider} (${chat.model}). Find it in the sidebar.` });
  return chat;
}

const checkedAttachments = (options, ports) => ({ images: checkedImages(options?.images), videos: checkedVideos(options?.videos, ports.uploadsRoot?.()) });
const attachedAsk = (videos) => (videos.length ? "Look at the attached video." : "Look at the attached images.");

function createTaskSend({ store, settings, ports, addTask, now, learning, flow, access }) {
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
  async function sendFromRoutine(prompt, { routineId, runId, name, permissionMode }) {
    if (!settings().enabled) throw new Error("Turn Angelo on in Settings › Church first.");
    const words = typeof prompt === "string" ? prompt.trim().slice(0, 20000) : "";
    if (!words) throw new Error("The Routine has no prompt.");
    if (![routineId, runId, name].every((field) => typeof field === "string" && field)) throw new Error("A Routine Run needs its Routine.");
    const routine = { routineId, runId, name: name.slice(0, 80) };
    const taskId = addTask(words, taskPermissionMode(settings().permissionMode, permissionMode), [], settings().outcome, words, null, { routine });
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
  async function send(prompt, options = {}, executionGrant = null, handoff = null) {
    if (!handoff) return sendNew(prompt, options, executionGrant, { key: null, requestAccess: null, wait: false });
    return (handoff.key && rejoin(handoff)) || sendNew(prompt, options, executionGrant, { ...handoff, wait: true });
  }
  async function sendNew(prompt, options, executionGrant, handoff) {
    const { images, videos } = checkedAttachments(options, ports);
    const attached = images.length + videos.length;
    const execution = options?.execution === true;
    if (typeof prompt !== "string" || (!prompt.trim() && !attached)) throw new Error("Type what you need first.");
    const direct = parseDirectRun(prompt);
    if (direct) {
      if (execution) throw new Error("Choose a direct provider or an execution task, not both.");
      if (options?.analysis !== undefined) throw new Error("Choose a direct provider or an analysis selection, not both.");
      return runDirectMessage({ direct, prompt, images, videos, options, ports, store, say });
    }
    if (!settings().enabled) throw new Error("Turn Angelo on in Settings › Church first.");
    const words = prompt.trim() || attachedAsk(videos);
    const requested = parseAnalysis(words, options?.analysis);
    if (execution && (requested || options.replyTo)) throw new Error("An execution task cannot also select analysis or reply to an existing task.");
    const analysis = requested ? await resolveAnalysis(requested.selection, ports.models) : null;
    const quoted = typeof options?.replyTo === "string" ? store.read().messages.find((message) => message.id === options.replyTo) : null;
    const replyTo = quoted ? { id: quoted.id, text: quoted.text.slice(0, 200) } : null;
    const target = quoted?.taskId ? store.task(quoted.taskId) : null;
    if (!analysis && target && !attached && prompt.trim() && ["needs-answer", "waiting", "started"].includes(target.state))
      return learning.after(flow.actions.replyToTask(target, prompt.trim().slice(0, 20000), replyTo), { text: prompt.trim(), at: now() });
    const taskId = addTask(
      withVideos(withoutRoutingMentions(requested?.prompt ?? words), videos),
      executionMode(taskPermissionMode(settings().permissionMode, options?.permissionMode), executionGrant),
      images,
      analysis ? "reply" : settings().outcome,
      withVideos(words, videos),
      analysis,
      { execution, executionGrant, handoff: handoff.key, videos },
    );
    access.bind(taskId, handoff.requestAccess);
    const call = typeof options?.call === "string" && options.call ? options.call.slice(0, 64) : null;
    const message = say({ role: "user", text: prompt.trim(), taskId, images: images.length, videos, pending: true, replyTo, call });
    if (images.length && message) keepMessageImages(ports.messageImages, store, message.id, images);
    const routed = learning.after(routeTurn(call, taskId, message?.id ?? null), message);
    return handoff.wait ? handOff(handoff, taskId, routed) : store.task(taskId);
  }
  return { send, sendFromRoutine };
}

module.exports = { createTaskSend };
