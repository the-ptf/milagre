const { z } = require("zod");
const { IDEA_TOOL } = require("@milagre/shared/orchestrator-ideas");

const FOLLOW_UP_PROMPT = [
  "Angelo here. Before this task wraps up, look once for related work worth doing next: the same bug elsewhere, a missing test, the same fix needed in another place, or a loose end this change left.",
  "Only read code, logs, pull requests and issues. Change nothing, open nothing, message no one.",
  `If you find something clearly worth doing, call ${IDEA_TOOL} once with the best one. If nothing is, say "Nothing to add." Either way, reply in one line.`,
].join("\n\n");

/**
 * After an Angelo task's first completed turn, its agent looks once for related work and proposes it with
 * orchestrator_propose_idea. The idea shows in Angelo's conversation; nothing runs until the owner says Do it.
 */
function createIdeaFollowUps({ store, settings, now, taskOfChat, sessionOf, messageTask, ideas }) {
  const wanted = () => {
    const config = settings();
    return config.enabled && config.ideasFollowUps;
  };
  const eligible = (task) => task && task.state === "started" && !task.remoteTaskId && !task.analysis && !task.review && !task.routine;

  function observe(chatId, event) {
    if (event.type !== "turn-completed" || !wanted()) return;
    const task = taskOfChat(chatId);
    if (!eligible(task) || task.followUpAt) return;
    const session = sessionOf(chatId);
    if (!session || session.archived || session.orchestrator?.blocked || session.queued?.length) return;
    store.updateTask(task.id, () => ({ followUpAt: now() }));
    void Promise.resolve()
      .then(() => messageTask(task.id, FOLLOW_UP_PROMPT))
      .catch((error) => console.warn("[orchestrator] couldn't ask a task for follow-up ideas:", error.message));
  }

  function tools(chatId) {
    const task = wanted() ? taskOfChat(chatId) : null;
    if (!eligible(task)) return [];
    return [
      {
        name: IDEA_TOOL,
        description:
          "This Chat is an Angelo task. Propose one piece of related work for the owner to approve: Angelo posts it in its conversation with Do it and Not now, and starts it as a new task only if they say Do it. Call it at most once per turn, only for something clearly worth doing.",
        input: {
          text: z
            .string()
            .trim()
            .min(1)
            .max(600)
            .describe(
              "The message to the owner, in Angelo's voice and in the owner's language: what you found, where (file:line, PR or issue), and a short question. E.g. 'Desktop's sign-in sheet has the same race as #1702 in SignInSheet.tsx:88. Want me to fix it there too?'",
            ),
          title: z.string().trim().min(1).max(120).describe("The work in one line, as a task title"),
          brief: z.string().trim().min(1).max(4000).describe("What the task should do and why, with the files and evidence you read"),
          sources: z
            .array(z.object({ title: z.string().max(80), url: z.string().url() }))
            .max(6)
            .optional()
            .describe("Links to the PR, issue, CI run or page the idea comes from"),
        },
        readOnly: false,
        run: async (input) => {
          const current = taskOfChat(chatId);
          if (!eligible(current)) throw new Error("This Chat is no longer an Angelo task.");
          const result = ideas.propose(input, { source: "follow-up", projectPath: current.projectPath, fromTaskId: current.id });
          if (result.status === "duplicate") return "Angelo already has this idea. End your turn.";
          if (result.status === "disabled") return "Angelo isn't taking ideas right now. End your turn.";
          return "Angelo will ask the owner. Don't start the work; end your turn with one line saying what you proposed.";
        },
      },
    ];
  }

  return { observe, tools };
}

module.exports = { createIdeaFollowUps, FOLLOW_UP_PROMPT };
