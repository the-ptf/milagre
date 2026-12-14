const { randomUUID } = require("node:crypto");
const { z } = require("zod");
const { ASSISTANT_TASK_ID, WORK_SUGGESTION_TOOL, canRetractSuggestion, taskPermissionMode } = require("@milagre/shared/orchestrator");

const { callerMode } = require("../agents/permissions.cjs");
const { executionMode } = require("./execution-grant.cjs");

function createWorkSuggestions({ store, orchestrator, sessionOf, executionScopeForChat }) {
  function modeFor(scope) {
    const mode = callerMode(scope.permissionMode);
    return executionMode(taskPermissionMode(store.read().settings.permissionMode, mode), { permissionMode: mode });
  }
  function eligible(chatId) {
    const { settings } = store.read();
    const session = sessionOf(chatId);
    return (
      settings.enabled &&
      settings.suggestSeparateWorkInChats &&
      session &&
      !session.archived &&
      session.orchestrator?.taskId !== ASSISTANT_TASK_ID &&
      (settings.suggestionScope === "all" || !(session.orchestrator || session.routine || session.parent))
    );
  }
  function propose(chatId, { title, brief }) {
    if (!eligible(chatId)) return { status: "disabled" };
    const current = store.read().suggestions.find((entry) => entry.chatId === chatId);
    if (current?.title === title && current.brief === brief) return { status: current.status, suggestionId: current.id };
    if (current?.status === "pending") throw new Error("This Chat already has a suggestion waiting for a decision.");
    if (current?.status === "accepted" && canRetractSuggestion(store.task(current.id))) throw new Error("The previous suggestion can still be undone.");
    const session = sessionOf(chatId);
    const scope = executionScopeForChat(chatId, session.permissionMode);
    if (!scope) return { status: "disabled" };
    const entry = {
      id: randomUUID(),
      chatId,
      title,
      brief,
      permissionMode: modeFor(scope),
      automated: Boolean(session.orchestrator || session.routine || session.parent),
      status: "pending",
    };
    store.update((state) => ({ ...state, suggestions: [...state.suggestions.filter((old) => old.chatId !== chatId), entry] }));
    return { status: entry.status, suggestionId: entry.id };
  }
  function replace(id, patch) {
    store.update((state) => ({ ...state, suggestions: state.suggestions.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)) }));
  }
  return {
    tools(chatId) {
      if (!eligible(chatId)) return [];
      return [
        {
          name: WORK_SUGGESTION_TOOL,
          description:
            "When you discover independent work outside this Chat’s scope, offer it to Angelo as a separate task. The user reviews the title and decides in the composer. Keep the original work moving.",
          input: {
            title: z.string().trim().min(1).max(140).describe("The specific separate fix or task, in one line"),
            brief: z.string().trim().min(1).max(4000).describe("The finding, relevant context and intended outcome for Angelo"),
          },
          readOnly: false,
          run: async (input) => JSON.stringify(propose(chatId, input)),
        },
      ];
    },
    async resolve(id, action) {
      const entry = store.read().suggestions.find((item) => item.id === id);
      if (!entry || !eligible(entry.chatId)) throw new Error("This suggestion is no longer available.");
      if (action === "undo" && entry.status === "accepted") {
        if (!canRetractSuggestion(store.task(id))) throw new Error("This task has already started. Open it in Angelo.");
        store.update((state) => ({
          ...state,
          tasks: state.tasks.filter((task) => task.id !== id),
          messages: state.messages.filter((message) => message.taskId !== id),
          suggestions: state.suggestions.map((item) => (item.id === id ? { ...item, id: randomUUID(), status: "pending" } : item)),
        }));
        return;
      }
      if (entry.status !== "pending") return;
      if (action === "dismiss") replace(id, { status: "dismissed" });
      else if (action === "accept" || action === "accept-brief") {
        const scope = executionScopeForChat(entry.chatId, sessionOf(entry.chatId).permissionMode);
        if (!scope) throw new Error("This Chat cannot create tasks in a Project.");
        const mode = executionMode(modeFor(scope), { permissionMode: entry.permissionMode ?? "ask" });
        const prompt = action === "accept-brief" ? [entry.title, entry.brief].join("\n\n") : entry.title;
        orchestrator.acceptSuggestion(entry, prompt, { projectPaths: scope.projectPaths, permissionMode: mode });
      } else throw new Error("Unknown suggestion action.");
    },
  };
}
module.exports = { createWorkSuggestions };
