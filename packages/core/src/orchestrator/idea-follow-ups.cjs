const { z } = require("zod");
const { IDEA_TOOL, takesIdeas } = require("@milagre/shared/orchestrator-ideas");

const FOLLOW_UP_PROMPT = [
  "Angelo here. Before this task wraps up, look once for related work worth doing next: the same bug elsewhere, a missing test, the same fix needed in another place, or a loose end this change left.",
  "You can only read here: change nothing and start nothing.",
  `If you find something clearly worth doing, call ${IDEA_TOOL} once with the best one. If nothing is, say "Nothing to add." Either way, reply in one line.`,
].join("\n\n");

/** The look's prompt, with the ideas Angelo already proposed in the Project so it doesn't reword one. */
function followUpPrompt(titles) {
  if (!titles.length) return FOLLOW_UP_PROMPT;
  return [
    FOLLOW_UP_PROMPT,
    `Angelo already proposed these here. Don't propose any of them again, even in other words:\n${titles.map((title) => `- ${title}`).join("\n")}`,
  ].join("\n\n");
}

/** What the "Idea · after …" label names: the task's newest PR as #number, else its title. */
function afterLabel(task, session) {
  const number = session?.summary?.pullRequests?.map((ref) => ref.match(/\/pull\/(\d+)/)?.[1]).findLast(Boolean);
  return number ? `#${number}` : task.title || null;
}

/**
 * After an Angelo task's first completed turn, a read-only side question forked from its Chat looks once for related work
 * and proposes it with orchestrator_propose_idea, whatever the task's permission mode. The idea shows in Angelo's
 * conversation; nothing runs until the owner says Do it.
 */
function createIdeaFollowUps({ store, settings, now, taskOfChat, sessionOf, aside, ideas }) {
  const wanted = () => takesIdeas(settings(), "follow-up");
  const eligible = (task) => task && task.state === "started" && !task.remoteTaskId && !task.analysis && !task.review && !task.routine;

  function observe(chatId, event) {
    if (event.type !== "turn-completed" || !wanted()) return;
    const task = taskOfChat(chatId);
    if (!eligible(task) || task.followUpAt) return;
    const session = sessionOf(chatId);
    if (!session || session.archived || session.orchestrator?.blocked || session.queued?.length || aside.shown(chatId)) return;
    store.updateTask(task.id, () => ({ followUpAt: now() }));
    void Promise.resolve()
      .then(() => aside.ask(chatId, followUpPrompt(ideas.titles(task.projectPath)), [proposeTool(chatId)]))
      .catch((error) => console.warn("[orchestrator] couldn't ask a task for follow-up ideas:", error.message));
  }

  function proposeTool(chatId) {
    let proposed = false;
    return {
      name: IDEA_TOOL,
      description:
        "Propose one piece of related work for the owner to approve: Angelo posts it in its conversation with Do it and Not now, and starts it as a new task only if they say Do it. Call it at most once per turn, only for something clearly worth doing.",
      input: {
        title: z.string().trim().min(1).max(80).describe("The work in a few words, as a task title, e.g. 'Guard the passkey request'"),
        text: z
          .string()
          .trim()
          .min(1)
          .max(160)
          .describe(
            "One short line in the owner's language that names the problem so they recognise it, not its cause, e.g. 'Desktop sign-in shows the passkey prompt twice too.'",
          ),
        detail: z
          .string()
          .trim()
          .max(60)
          .optional()
          .describe("A few words on where or since when, without the Project's name, e.g. 'failing since 07:12' or 'SignInSheet.tsx:88'"),
        brief: z.string().trim().min(1).max(4000).describe("What the task should do and why, with the files and evidence you read"),
      },
      readOnly: true,
      run: async (input) => {
        const current = wanted() ? taskOfChat(chatId) : null;
        if (!eligible(current)) throw new Error("That Chat is no longer an Angelo task.");
        if (proposed) return "You already proposed this look's idea. End your turn.";
        proposed = true;
        const origin = { source: "follow-up", projectPath: current.projectPath, fromTaskId: current.id, after: afterLabel(current, sessionOf(chatId)) };
        const result = ideas.propose(input, origin);
        if (result.status === "duplicate") return "Angelo already has this idea. End your turn.";
        if (result.status === "disabled") return "Angelo isn't taking ideas right now. End your turn.";
        if (result.status === "full") return "Angelo has too many ideas waiting for the owner. Don't propose more; end your turn.";
        return "Angelo will ask the owner. Don't start the work; end your turn with one line saying what you proposed.";
      },
    };
  }

  return { observe };
}

module.exports = { createIdeaFollowUps, FOLLOW_UP_PROMPT };
