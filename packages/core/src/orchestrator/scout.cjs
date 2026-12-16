const { IDEA_TOOL, sameIdea, takesIdeas } = require("@milagre/shared/orchestrator-ideas");
const { alreadyProposed, ideaTool } = require("./idea-tool.cjs");

const IDEAS_MAX = 3;
const PROJECTS_MAX = 5;
const QUIET = Object.freeze({ status: "quiet", summary: "Nothing worth doing today" });

const SCOUT_PREAMBLE = "Angelo's morning scout. You can only read: change nothing, start nothing, message no one.";

/** The brief a new "Daily scout" Routine starts with; the owner can edit it in Routines. */
const SCOUT_PROMPT = [
  "Look over what turned up in each Project below as the owner's assistant would on a morning: why it is failing, what a blocked PR needs, what an assigned issue asks for.",
  "Read the code and the evidence before proposing anything. Propose only work the owner would be glad to have done, each one small enough for a single task.",
].join("\n\n");

const fence = (text) => `\`\`\`\n${text.replaceAll("```", "'''")}\n\`\`\``;

function describe(signal) {
  if (signal.kind === "ci") {
    const failing = signal.checks.map((check) => `- ${check.name}${check.summary ? `: ${check.summary}` : ""}${check.url ? ` (${check.url})` : ""}`);
    const logs = signal.checks.filter((check) => check.log).map((check) => `Failed log of ${check.name}, last lines:\n${fence(check.log)}`);
    const since = signal.since ? ` since ${signal.since}` : "";
    return [`CI is failing on ${signal.branch}${since}${signal.url ? ` (${signal.url})` : ""}. Failing checks:`, ...failing, ...logs].join("\n");
  }
  const label = { pr: "Your PR", review: "Review requested of you:", issue: "Issue assigned to you:" }[signal.kind];
  const problem = signal.problem ? ` (${signal.problem})` : "";
  return `${label} #${signal.number} ${signal.title}${problem} ${signal.url}`;
}

const names = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list.at(-1)}` : list[0]);
const count = (n) => `${n} idea${n === 1 ? "" : "s"}`;

/**
 * Angelo's morning scout: looks at the owner's Projects, investigates what turned up in a read-only session, and posts
 * one intro message with up to three ideas. `investigate({ projectPath, prompt, tools })` resolves when that session's
 * turn ends. A Run returns `{ status, summary }` for the Routine's Run to finish with, and fails when it has no idea to
 * show because a Project couldn't be looked into.
 */
function createScout({ settings, projects, signals, investigate, ideas }) {
  function investigationPrompt(prompt, project, found, left) {
    return [
      SCOUT_PREAMBLE,
      prompt,
      `Project: ${project.name} (${project.path})\nWhat turned up:\n${found.map((signal) => describe(signal)).join("\n\n")}`,
      ...alreadyProposed(ideas.titles(project.path)),
      `Propose at most ${count(left)} with ${IDEA_TOOL}, most valuable first, only things clearly worth doing. If there is nothing, say "Nothing to add."`,
    ].join("\n\n");
  }

  async function run(prompt) {
    if (!takesIdeas(settings(), "scout")) return QUIET;
    const listed = (await projects()).toSorted((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path)).slice(0, PROJECTS_MAX);
    const looked = await Promise.all(listed.map(async (project) => ({ project, found: await signals.collect(project.path) })));
    const proposals = [];
    const failures = [];
    for (const { project, found } of looked) {
      if (!found.length) continue;
      if (proposals.length >= IDEAS_MAX) break;
      const tool = ideaTool({
        description: `Propose a piece of work for the owner to approve: Angelo posts it with Do it and Not now, and starts it as a task only if they say Do it. At most ${IDEAS_MAX} ideas in all this morning; only for something clearly worth doing.`,
        run: async (input) => {
          if (proposals.length >= IDEAS_MAX) return "Angelo already has all the ideas it takes this morning. End your turn.";
          if (proposals.some((entry) => sameIdea(entry, { title: input.title, projectPath: project.path })))
            return "You already proposed this idea. End your turn.";
          proposals.push({ ...input, source: "scout", projectPath: project.path, fromTaskId: null, after: null });
          return "Angelo will ask the owner. Don't start the work; end your turn with one line saying what you proposed.";
        },
      });
      try {
        await investigate({ projectPath: project.path, prompt: investigationPrompt(prompt, project, found, IDEAS_MAX - proposals.length), tools: [tool] });
      } catch (error) {
        console.warn(`[orchestrator] the morning scout couldn't look into ${project.name}:`, error.message);
        failures.push(`Couldn't look into ${project.name}: ${error.message}`);
      }
    }
    if (!proposals.length) {
      if (failures.length) throw new Error(failures.join("\n"));
      return QUIET;
    }
    const nameOf = new Map(listed.map((project) => [project.path, project.name]));
    const intro = (posted) => `Morning scout: ${count(posted.length)} from ${names([...new Set(posted.map((entry) => nameOf.get(entry.projectPath)))])}.`;
    const result = ideas.proposeBatch(proposals, { intro });
    if (result.posted + result.held) return { status: "acted", summary: count(result.posted + result.held) };
    if (failures.length) throw new Error(failures.join("\n"));
    return QUIET;
  }

  return { run };
}

module.exports = { createScout, SCOUT_PROMPT };
