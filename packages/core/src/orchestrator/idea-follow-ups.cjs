const { IDEA_TOOL, takesIdeas } = require("@milagre/shared/orchestrator-ideas");
const { alreadyProposed, ideaTool } = require("./idea-tool.cjs");

const FOLLOW_UP_PROMPT = [
  "Angelo here. Before this task wraps up, look once for related work worth doing next: the same bug elsewhere, a missing test, the same fix needed in another place, or a loose end this change left.",
  "You can only read here: change nothing and start nothing.",
  `If you find something clearly worth doing, call ${IDEA_TOOL} once with the best one. If nothing is, say "Nothing to add." Either way, reply in one line.`,
].join("\n\n");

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
    const unmark = () => store.updateTask(task.id, () => ({ followUpAt: undefined }));
    void Promise.resolve()
      .then(() => aside.ask(chatId, [FOLLOW_UP_PROMPT, ...alreadyProposed(ideas.titles(task.projectPath))].join("\n\n"), [proposeTool(chatId)]))
      .then(
        (asked) => {
          if (asked === null) unmark();
        },
        (error) => {
          unmark();
          console.warn("[orchestrator] couldn't ask a task for follow-up ideas:", error.message);
        },
      );
  }

  function proposeTool(chatId) {
    let proposed = false;
    return ideaTool({
      description:
        "Propose one piece of related work for the owner to approve: Angelo posts it in its conversation with Do it and Not now, and starts it as a new task only if they say Do it. Call it at most once per turn, only for something clearly worth doing.",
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
    });
  }

  return { observe };
}

module.exports = { createIdeaFollowUps, FOLLOW_UP_PROMPT };
