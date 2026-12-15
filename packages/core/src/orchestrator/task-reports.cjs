const { createActivityTracker } = require("@milagre/shared/chat-activity");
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
 * A task Angelo runs on this computer reports back in the conversation once its work for the owner's request ends: what
 * its agent said, or why its turn failed, as the reply to that request. One report per request, so the owner's own turns
 * in the task's Chat and the checks' fix rounds don't post again. A turn stopped by a usage limit is moved, not reported.
 */
function createTaskReports({ store, chatKeyOf, say }) {
  const activity = createActivityTracker();
  return {
    observe(chatKey, event) {
      const { completion } = activity.observe(chatKey, event);
      if (!completion || (completion.failed && completion.event?.limit)) return;
      const task = store.read().tasks.find((entry) => !entry.remoteTaskId && chatKeyOf(entry) === chatKey);
      if (!task) return;
      const { messages } = store.read();
      const asked = requestOf(messages, task.id);
      if (!asked || messages.some((message) => message.answers === asked.id && message.report)) return;
      say({ role: "bot", taskId: task.id, text: reportText(task, completion), answers: asked.id, report: true });
    },
  };
}

module.exports = { createTaskReports };
