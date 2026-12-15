const { createActivityTracker, notificationPreview, outlivesTurn } = require("@milagre/shared/chat-activity");
const { isTurnEnd } = require("@milagre/shared/agent-runs");
const { plainAnswer } = require("./assistant.cjs");

const REPORT_MAX = 400;

/** The owner's latest request a task works on: the message that made it, or a follow-up Angelo passed to it. */
function requestOf(messages, taskId) {
  return messages.findLast((message) => message.role === "user" && message.taskId === taskId && message.kind !== "answer") ?? null;
}

function cut(text) {
  return text.length > REPORT_MAX ? `${text.slice(0, REPORT_MAX - 1).trimEnd()}…` : text;
}

/** The agent's first paragraph of prose, without markdown: the thread shows plain text and the task's Chat keeps the rest. */
function firstParagraph(body) {
  const paragraphs = String(body ?? "")
    .replace(/```[\s\S]*?(?:```|$)/g, "\n\n")
    .split(/\n\s*\n/)
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map((line) => line.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/, ""))
        .join(" ")
        .replace(/(\*\*|__)(.+?)\1/g, "$2")
        .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2"),
    );
  return plainAnswer(paragraphs.find((paragraph) => paragraph.trim()) ?? "");
}

function reportText(task, { failed, body }) {
  const said = firstParagraph(body);
  if (failed) return cut(`${task.title} stopped: ${said.replace(/[.!]+$/, "") || "its turn failed"}. Open its Chat to see what happened.`);
  return said ? cut(`${task.title} finished: ${said}`) : `${task.title} finished its turn.`;
}

/**
 * A task Angelo runs on this computer reports back in the conversation once its work for each of the owner's requests
 * ends: what its agent said, or why its turn or the background work that turn started failed, as the reply to that
 * request. The request is the one that had reached the agent when the turn started (`message-sent` fires only when a
 * message starts or steers into a turn, never while it is queued), so a follow-up queued behind a running turn gets its
 * own report. A turn that ends while background work goes on owes its report until the last of that work ends, even when
 * the next request starts or fails meanwhile; a failed turn reports at once, since that work can't change it. One report per request, so the owner's own turns in the task's Chat and the checks' fix
 * rounds don't post again. A turn stopped by a usage limit is moved, not reported.
 */
function createTaskReports({ store, chatKeyOf, say }) {
  const activity = createActivityTracker();
  const chats = new Map();
  const taskOf = (chatKey) => store.read().tasks.find((entry) => !entry.remoteTaskId && chatKeyOf(entry) === chatKey) ?? null;
  const chatOf = (chatKey) => {
    if (!chats.has(chatKey)) chats.set(chatKey, { request: undefined, preview: "", owed: [], owners: new Map(), failures: new Map() });
    return chats.get(chatKey);
  };
  function begin(chat, chatKey, event, fresh = true) {
    if (event.type === "turn-started" && chat.request !== undefined) return;
    const task = taskOf(chatKey);
    chat.request = (task && requestOf(store.read().messages, task.id)?.id) ?? null;
    if (fresh) chat.preview = "";
  }
  function background(chat, agent) {
    if (!outlivesTurn(agent)) return;
    if (!chat.owners.has(agent.id)) chat.owners.set(agent.id, chat.request ?? null);
    const owner = chat.owners.get(agent.id);
    if (agent.status === "failed" && owner && !chat.failures.has(owner)) chat.failures.set(owner, agent.title || "its background work");
  }
  function ended(chat, chatKey, event) {
    const failed = event.type === "turn-failed";
    if (chat.request === undefined) begin(chat, chatKey, { type: "message-sent" }, false);
    if (event.type !== "turn-cancelled" && !event.quiet && !(failed && event.limit) && chat.request)
      chat.owed.push({ id: chat.request, failed, body: failed ? event.message : chat.preview });
    chat.request = undefined;
    chat.preview = "";
  }
  function settle(chat, chatKey) {
    const working = activity.background(chatKey) > 0;
    const due = chat.owed.filter((entry) => entry.failed || !working);
    chat.owed = chat.owed.filter((entry) => !due.includes(entry));
    const task = taskOf(chatKey);
    for (const entry of task ? due : []) {
      const { messages } = store.read();
      const asked = messages.find((message) => message.id === entry.id);
      if (!asked || messages.some((message) => message.answers === asked.id && message.report)) continue;
      const work = chat.failures.get(entry.id);
      const outcome = !entry.failed && work ? { failed: true, body: `${work} failed` } : entry;
      say({ role: "bot", taskId: task.id, text: reportText(task, outcome), answers: asked.id, report: true }, { source: chatKey, urgent: outcome.failed });
    }
    if (working) return;
    chat.owners.clear();
    chat.failures.clear();
  }
  return {
    observe(chatKey, event) {
      const chat = chatOf(chatKey);
      if (event?.type === "message-sent" || event?.type === "turn-started") begin(chat, chatKey, event);
      else if (event?.type === "text-delta") chat.preview = notificationPreview(chat.preview, event.text, event.startsMessage);
      else if (event?.type === "subagent-update") background(chat, event.agent ?? {});
      else if (isTurnEnd(event)) ended(chat, chatKey, event);
      const { next } = activity.observe(chatKey, event);
      if (chat.owed.length && next !== "working" && next !== "waiting") settle(chat, chatKey);
    },
  };
}

module.exports = { createTaskReports };
