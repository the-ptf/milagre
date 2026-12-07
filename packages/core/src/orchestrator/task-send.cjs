const { parseDirectRun } = require("@milagre/shared/direct-run");
const { taskPermissionMode } = require("@milagre/shared/orchestrator");
const { parseAnalysis, resolveAnalysis } = require("./analysis.cjs");
const { checkedImages, keepMessageImages } = require("./images.cjs");
const { withoutRoutingMentions } = require("./mentions.cjs");
const { executionMode } = require("./execution-grant.cjs");

async function runDirectMessage({ direct, prompt, images, options, ports, store, say }) {
  if (direct.context) throw new Error("Include the work after a colon, or send this from the Chat whose work you want to continue.");
  const chat = await ports.runDirect({ ...direct, images, permissionMode: options?.permissionMode });
  const message = say({ role: "user", text: prompt.trim(), images: images.length });
  if (images.length && message) keepMessageImages(ports.messageImages, store, message.id, images);
  say({ role: "bot", text: `Started a Chat with ${chat.provider} (${chat.model}). Find it in the sidebar.` });
  return chat;
}

function createTaskSend({ store, settings, ports, addTask, now, learning, flow }) {
  const { say, routeAndStart } = flow;
  const callTurns = new Map();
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
  async function send(prompt, options = {}, executionGrant = null) {
    const images = checkedImages(options?.images);
    const execution = options?.execution === true;
    if (typeof prompt !== "string" || (!prompt.trim() && !images.length)) throw new Error("Type what you need first.");
    const direct = parseDirectRun(prompt);
    if (direct) {
      if (execution) throw new Error("Choose a direct provider or an execution task, not both.");
      if (options?.analysis !== undefined) throw new Error("Choose a direct provider or an analysis selection, not both.");
      return runDirectMessage({ direct, prompt, images, options, ports, store, say });
    }
    if (!settings().enabled) throw new Error("Turn Angelo on in Settings › Church first.");
    const words = prompt.trim() || "Look at the attached images.";
    const requested = parseAnalysis(words, options?.analysis);
    if (execution && (requested || options.replyTo)) throw new Error("An execution task cannot also select analysis or reply to an existing task.");
    const analysis = requested ? await resolveAnalysis(requested.selection, ports.models) : null;
    const quoted = typeof options?.replyTo === "string" ? store.read().messages.find((message) => message.id === options.replyTo) : null;
    const replyTo = quoted ? { id: quoted.id, text: quoted.text.slice(0, 200) } : null;
    const target = quoted?.taskId ? store.task(quoted.taskId) : null;
    if (!analysis && target && !images.length && prompt.trim() && ["needs-answer", "waiting", "started"].includes(target.state))
      return learning.after(flow.actions.replyToTask(target, prompt.trim().slice(0, 20000), replyTo), { text: prompt.trim(), at: now() });
    const taskId = addTask(
      withoutRoutingMentions(requested?.prompt ?? words),
      executionMode(taskPermissionMode(settings().permissionMode, options?.permissionMode), executionGrant),
      images,
      analysis ? "reply" : settings().outcome,
      words,
      analysis,
      { execution, executionGrant },
    );
    const call = typeof options?.call === "string" && options.call ? options.call.slice(0, 64) : null;
    const message = say({ role: "user", text: prompt.trim(), taskId, images: images.length, pending: true, replyTo, call });
    if (images.length && message) keepMessageImages(ports.messageImages, store, message.id, images);
    void learning.after(routeTurn(call, taskId, message?.id ?? null), message);
    return store.task(taskId);
  }
  return { send, sendFromRoutine };
}

module.exports = { createTaskSend };
