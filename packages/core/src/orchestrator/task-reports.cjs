const { createActivityTracker, outlivesTurn } = require("@milagre/shared/chat-activity");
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

/** The background work of a turn that failed after it ended (the agent's process quit under it), named for the report. */
function failedWork(event) {
  const agent = event?.type === "subagent-update" ? event.agent : null;
  return agent && outlivesTurn(agent) && agent.status === "failed" ? agent.title || "its background work" : null;
}

/**
 * A task Angelo runs on this computer reports back in the conversation once its work for the owner's request ends: what
 * its agent said, or why its turn or its background work failed, as the reply to that request. The request is the one
 * that had reached the agent when that work started (a follow-up a provider that can't steer queued behind it gets its
 * own report later). One report per request, so the owner's own turns in the task's Chat and the checks' fix rounds
 * don't post again. A turn stopped by a usage limit is moved, not reported.
 */
function createTaskReports({ store, chatKeyOf, say }) {
  const activity = createActivityTracker();
  const running = new Map();
  const taskOf = (chatKey) => store.read().tasks.find((entry) => !entry.remoteTaskId && chatKeyOf(entry) === chatKey) ?? null;
  return {
    observe(chatKey, event) {
      if (event?.type === "message-sent" || event?.type === "turn-started") {
        const task = taskOf(chatKey);
        const asked = task && requestOf(store.read().messages, task.id);
        if (event.type === "message-sent" || !running.get(chatKey)?.id) running.set(chatKey, { id: asked?.id ?? null, failed: null });
      }
      const failed = failedWork(event);
      if (failed && running.has(chatKey)) running.get(chatKey).failed ??= failed;
      const { completion } = activity.observe(chatKey, event);
      if (!completion || (completion.failed && completion.event?.limit)) return;
      const turn = running.get(chatKey);
      running.delete(chatKey);
      const task = taskOf(chatKey);
      if (!task) return;
      const { messages } = store.read();
      const asked = (turn?.id && messages.find((message) => message.id === turn.id)) || requestOf(messages, task.id);
      if (!asked || messages.some((message) => message.answers === asked.id && message.report)) return;
      const outcome = !completion.failed && turn?.failed ? { failed: true, body: `${turn.failed} failed` } : completion;
      say({ role: "bot", taskId: task.id, text: reportText(task, outcome), answers: asked.id, report: true }, { source: chatKey, urgent: outcome.failed });
    },
  };
}

module.exports = { createTaskReports };
